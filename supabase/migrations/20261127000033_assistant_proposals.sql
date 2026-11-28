-- Lists an AI assistant proposes for a project, waiting for a person to review
-- (2026-11-27). Through the MCP connector an assistant can read a project's
-- documents and send back a schedule (activities) or a submittal register. Like
-- the estimate takeoff, nothing it sends changes the project: the list waits on
-- the project's Schedule or Submittals screen, and someone who can write to the
-- project ticks what is right and adds it with the ordinary, RLS-checked inserts.

create table public.assistant_proposals (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  project_id     uuid not null references public.projects (id) on delete cascade,
  kind           text not null check (kind in ('schedule', 'submittals')),
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  payload        jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 600000),
  item_count     integer not null default 0,
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  accepted_count integer,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  decided_by     uuid references auth.users (id) on delete set null,
  decided_at     timestamptz
);
create index assistant_proposals_project_idx on public.assistant_proposals (project_id, kind, status, created_at desc);
create index assistant_proposals_org_idx on public.assistant_proposals (org_id);

alter table public.assistant_proposals enable row level security;
create policy assistant_proposals_select on public.assistant_proposals for select to authenticated
  using (private.can_read_project(project_id));
-- No direct writes: rows come in and are decided through the functions below.
revoke all on public.assistant_proposals from public, anon, authenticated;
grant select on public.assistant_proposals to authenticated;

create function public.submit_assistant_proposal(p_project uuid, p_kind text, p_title text, p_payload jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_id uuid; v_n integer;
begin
  if not private.can_write_project(p_project) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('schedule', 'submittals') then raise exception 'unknown kind' using errcode = '22023'; end if;
  if jsonb_typeof(p_payload -> 'items') is distinct from 'array' or jsonb_array_length(p_payload -> 'items') = 0 then
    raise exception 'nothing to review: the list is empty' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_payload -> 'items');
  if v_n > 500 then raise exception 'at most 500 items in one list' using errcode = '22023'; end if;
  select org_id into v_org from public.projects where id = p_project;
  if (select count(*) from public.assistant_proposals where project_id = p_project and status = 'pending') >= 20 then
    raise exception 'this project already has 20 lists waiting for review; review or dismiss some first' using errcode = '22023';
  end if;
  insert into public.assistant_proposals (org_id, project_id, kind, title, payload, item_count, created_by)
  values (v_org, p_project, p_kind, left(btrim(p_title), 200), p_payload, v_n, auth.uid())
  returning id into v_id;
  perform private.audit(v_org, 'project.' || p_kind || '_proposed', 'project', p_project::text,
    jsonb_build_object('title', left(btrim(p_title), 200), 'items', v_n));
  return v_id;
end $$;
revoke all on function public.submit_assistant_proposal(uuid, text, text, jsonb) from public, anon;
grant execute on function public.submit_assistant_proposal(uuid, text, text, jsonb) to authenticated;

-- Close a list once the reviewer has added what they wanted (or thrown it out).
create function public.decide_assistant_proposal(p_id uuid, p_status text, p_count integer default 0)
returns void
language plpgsql security definer set search_path = '' as $$
declare v public.assistant_proposals;
begin
  select * into v from public.assistant_proposals where id = p_id for update;
  if v.id is null or not private.can_write_project(v.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('accepted', 'dismissed') then raise exception 'unknown status' using errcode = '22023'; end if;
  if v.status <> 'pending' then raise exception 'this list has already been reviewed' using errcode = '22023'; end if;
  update public.assistant_proposals set status = p_status, accepted_count = case when p_status = 'accepted' then greatest(0, least(coalesce(p_count, 0), v.item_count)) end,
    decided_by = auth.uid(), decided_at = now() where id = p_id;
  perform private.audit(v.org_id, 'project.' || v.kind || '_' || p_status, 'project', v.project_id::text,
    jsonb_build_object('title', v.title, 'items', v.item_count, 'added', case when p_status = 'accepted' then coalesce(p_count, 0) end));
end $$;
revoke all on function public.decide_assistant_proposal(uuid, text, integer) from public, anon;
grant execute on function public.decide_assistant_proposal(uuid, text, integer) to authenticated;

-- The text of a document revision, pulled out in the browser at upload (or sent
-- by the assistant that filed it), so an assistant can read a specification or a
-- schedule without downloading the file. Kept out of document_revisions so the
-- register's own queries stay small.
create table public.document_revision_text (
  revision_id uuid primary key references public.document_revisions (id) on delete cascade,
  org_id      uuid not null references public.organizations (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 400000),
  created_at  timestamptz not null default now()
);
create index document_revision_text_org_idx on public.document_revision_text (org_id);
alter table public.document_revision_text enable row level security;
-- Readable exactly when the revision itself is (the subquery runs under the reader's own RLS).
create policy document_revision_text_select on public.document_revision_text for select to authenticated
  using (exists (select 1 from public.document_revisions r where r.id = revision_id));
revoke all on public.document_revision_text from public, anon, authenticated;
grant select on public.document_revision_text to authenticated;

create function public.set_revision_text(p_revision uuid, p_text text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v public.document_revisions; v_body text := left(btrim(coalesce(p_text, '')), 400000);
begin
  select * into v from public.document_revisions where id = p_revision;
  -- Only the person who uploaded the file may say what its text is.
  if v.id is null or v.uploaded_by is distinct from auth.uid() then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_body = '' then return; end if;
  insert into public.document_revision_text (revision_id, org_id, body) values (v.id, v.org_id, v_body)
  on conflict (revision_id) do update set body = excluded.body;
end $$;
revoke all on function public.set_revision_text(uuid, text) from public, anon;
grant execute on function public.set_revision_text(uuid, text) to authenticated;
