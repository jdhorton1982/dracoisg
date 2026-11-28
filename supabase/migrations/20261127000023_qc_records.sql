-- QC modules on Draco's data. Welding QC and Electrical QC (and the QC modules
-- that follow) run on their source apps' record tabs (MODULE_CONFIG, copied by
-- scripts/sync-qc-config.mjs). As in those apps, every record is one row keyed
-- by module + tab with the fields in `data`, so a new tab needs no migration.
create table public.qc_records (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  module      text not null references public.modules (key),
  tab         text not null check (tab ~ '^[A-Za-z][A-Za-z0-9_]{0,60}$'),
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 200000),
  parent_id   uuid references public.qc_records (id) on delete cascade,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  updated_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index qc_records_tab on public.qc_records (project_id, module, tab, created_at);
create index qc_records_org on public.qc_records (org_id, module);
-- Matching to the Piping Drawings register: weld no., heat no., flange no.
create index qc_records_weld_no on public.qc_records (project_id, (data->>'weld_id_number')) where tab = 'welds';
create index qc_records_heat_no on public.qc_records (org_id, (data->>'heat_number')) where tab = 'materials';
create index qc_records_flange_no on public.qc_records (project_id, (data->>'flange_no')) where tab = 'flangeMap';
alter table public.qc_records enable row level security;

-- Contracts and subcontracts are manager-only in the source apps; everything else follows project access.
create function private.qc_read(p_org uuid, p_project uuid, p_module text, p_tab text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, p_module)
     and case when p_tab in ('contracts', 'subcontracts') then private.can_manage_project(p_project) else private.can_read_project(p_project) end
$$;
create function private.qc_write(p_org uuid, p_project uuid, p_module text, p_tab text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, p_module)
     and exists (select 1 from public.projects where id = p_project and org_id = p_org)
     and case when p_tab in ('contracts', 'subcontracts') then private.can_manage_project(p_project) else private.can_write_project(p_project) end
$$;
create policy qc_records_select on public.qc_records for select to authenticated using (private.qc_read(org_id, project_id, module, tab));
create policy qc_records_insert on public.qc_records for insert to authenticated with check (private.qc_write(org_id, project_id, module, tab));
create policy qc_records_update on public.qc_records for update to authenticated
  using (private.qc_write(org_id, project_id, module, tab)) with check (private.qc_write(org_id, project_id, module, tab));
create policy qc_records_delete on public.qc_records for delete to authenticated
  using (private.qc_write(org_id, project_id, module, tab) and (created_by = auth.uid() or private.can_manage_project(project_id)));

create function private.qc_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id; new.project_id := old.project_id; new.module := old.module; new.tab := old.tab;
    new.created_by := old.created_by; new.created_at := old.created_at;
  else
    new.created_by := auth.uid(); new.created_at := now();
  end if;
  if new.parent_id is not null and not exists (select 1 from public.qc_records p where p.id = new.parent_id and p.project_id = new.project_id) then
    raise exception 'parent record is on another project' using errcode = '22023';
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
create trigger qc_records_guard before insert or update on public.qc_records for each row execute function private.qc_guard();
create trigger qc_records_audit after insert or update or delete on public.qc_records for each row execute function private.pm_audit();
grant select, insert, update, delete on public.qc_records to authenticated;

-- Files on QC records (WPS documents, certs, NDE reports, photos): <org>/<project>/<record>/<name>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('qc-files', 'qc-files', false, 52428800) on conflict (id) do nothing;
create policy "qc files readable on the project" on storage.objects for select to authenticated
  using (bucket_id = 'qc-files' and private.can_read_project(((storage.foldername(name))[2])::uuid)
         and private.can_access_org(((storage.foldername(name))[1])::uuid));
create policy "qc files added by project writers" on storage.objects for insert to authenticated
  with check (bucket_id = 'qc-files' and private.can_write_project(((storage.foldername(name))[2])::uuid)
              and exists (select 1 from public.projects p where p.id = ((storage.foldername(name))[2])::uuid and p.org_id = ((storage.foldername(name))[1])::uuid));
create policy "qc files removed by project managers" on storage.objects for delete to authenticated
  using (bucket_id = 'qc-files' and private.can_manage_project(((storage.foldername(name))[2])::uuid));
