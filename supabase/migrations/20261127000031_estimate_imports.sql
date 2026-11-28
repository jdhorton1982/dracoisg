-- Estimate document import (2026-11-27). An estimator uploads the bid documents
-- (bid schedules, specs, drawings, quotes) onto an estimate; the estimate-import
-- edge function reads each one and proposes line items, which the estimator
-- reviews before any of it touches the estimate. If the estimate is won, the same
-- files are filed into the project's Document Control.
--
-- Files live in the private "estimate-imports" bucket at
-- <org>/<estimate>/<uuid>-<file>. One row here per file read: it is the record of
-- what was read, what came back (so a review can be reopened without paying to
-- read the file again), what it cost in tokens, and the daily cap's counter.

-- Who may work on an estimate: the same rule as the estimates policies, as one
-- function so storage, this table and the edge function cannot drift from it.
create function private.can_manage_estimate(p_estimate uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when e.project_id is null then private.can_manage_org(e.org_id)
                else private.can_manage_project(e.project_id) end
      from public.estimates e where e.id = p_estimate), false)
$$;
revoke all on function private.can_manage_estimate(uuid) from public, anon;
grant execute on function private.can_manage_estimate(uuid) to authenticated;

create table public.estimate_imports (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  estimate_id   uuid not null references public.estimates (id) on delete cascade,
  file_name     text not null check (char_length(file_name) between 1 and 255),
  file_path     text not null check (char_length(file_path) <= 600),
  mime_type     text not null default 'application/octet-stream',
  size_bytes    bigint not null default 0 check (size_bytes >= 0),
  status        text not null default 'reading' check (status in ('reading', 'done', 'failed')),
  result        jsonb check (result is null or jsonb_typeof(result) = 'object'),
  error         text,
  model         text,
  input_tokens  int,
  output_tokens int,
  document_id   uuid references public.documents (id) on delete set null,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  finished_at   timestamptz
);
comment on table public.estimate_imports is 'One row per bid document read onto an estimate. Written by the estimate-import edge function only.';
comment on column public.estimate_imports.document_id is 'Set when the file was filed into Document Control after the estimate was won.';
create index estimate_imports_estimate on public.estimate_imports (estimate_id, created_at desc);
create index estimate_imports_org_day on public.estimate_imports (org_id, created_at desc);
create index estimate_imports_document on public.estimate_imports (document_id) where document_id is not null;
create index estimate_imports_created_by on public.estimate_imports (created_by) where created_by is not null;

alter table public.estimate_imports enable row level security;
create policy estimate_imports_select on public.estimate_imports for select to authenticated
  using (private.can_manage_estimate(estimate_id));
-- No insert, update or delete for signed-in users: the edge function writes with
-- the service role after checking the caller, and rows go with their estimate.
revoke all on public.estimate_imports from public, anon, authenticated;
grant select on public.estimate_imports to authenticated;

-- Record that an imported file now lives in Document Control. The document must be
-- one the caller can see and in the same company, so this cannot be pointed at
-- another company's file.
create function public.mark_estimate_import_filed(p_import uuid, p_document uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.estimate_imports;
begin
  select * into v from public.estimate_imports where id = p_import;
  if not found or not private.can_manage_estimate(v.estimate_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.documents d where d.id = p_document and d.org_id = v.org_id) then
    raise exception 'document not found' using errcode = 'P0002';
  end if;
  update public.estimate_imports set document_id = p_document where id = p_import;
end $$;
revoke all on function public.mark_estimate_import_filed(uuid, uuid) from public, anon;
grant execute on function public.mark_estimate_import_filed(uuid, uuid) to authenticated;

-- The files. 60 MB each; the reader itself takes less, the rest is headroom for
-- keeping a large drawing set with the bid even when it has to be split to be read.
insert into storage.buckets (id, name, public, file_size_limit)
values ('estimate-imports', 'estimate-imports', false, 62914560) on conflict (id) do nothing;

create policy estimate_imports_files_select on storage.objects for select to authenticated
  using (bucket_id = 'estimate-imports' and private.can_manage_estimate(((storage.foldername(name))[2])::uuid));
create policy estimate_imports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'estimate-imports'
    and private.can_manage_estimate(((storage.foldername(name))[2])::uuid)
    and exists (select 1 from public.estimates e
                 where e.id = ((storage.foldername(name))[2])::uuid
                   and e.org_id = ((storage.foldername(name))[1])::uuid));
create policy estimate_imports_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'estimate-imports' and private.can_manage_estimate(((storage.foldername(name))[2])::uuid));
