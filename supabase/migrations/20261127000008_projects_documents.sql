-- Phase 1.1 and 1.2 of the implementation plan (2026-11-27): projects in Core,
-- and the project document register with revisions. Every module files its
-- documents here; the Draco Viewer opens them; the turnover book draws from them.
-- Writes go through the functions below (role-checked, audited); tables are read-only to clients.

create table public.disciplines (
  key        text primary key check (key ~ '^[a-z_]{2,40}$'),
  name       text not null,
  sort_order int not null default 100
);
insert into public.disciplines (key, name, sort_order) values
  ('general', 'General', 1), ('civil', 'Civil', 10), ('structural', 'Structural steel', 20),
  ('piping', 'Piping', 30), ('welding', 'Welding', 35), ('mechanical', 'Mechanical', 40),
  ('electrical', 'Electrical', 50), ('instrumentation', 'Instrumentation', 55), ('telecom', 'Telecom', 60),
  ('coating', 'Coating', 70), ('commissioning', 'Commissioning', 80), ('safety', 'Safety', 90);
alter table public.disciplines enable row level security;
create policy disciplines_select on public.disciplines for select to anon, authenticated using (true);
revoke all on public.disciplines from anon, authenticated;
grant select on public.disciplines to anon, authenticated;

create table public.projects (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 160),
  number      text check (char_length(number) <= 60),
  client      text check (char_length(client) <= 160),
  location    text check (char_length(location) <= 200),
  industry_key text references public.industries (key),
  status      text not null default 'active' check (status in ('bidding', 'active', 'on_hold', 'complete', 'archived')),
  starts_on   date,
  ends_on     date,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, number)
);
create index projects_org_idx on public.projects (org_id, status);

create table public.project_areas (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 120),
  code       text check (char_length(code) <= 30),
  sort_order int not null default 100,
  unique (project_id, name)
);

create table public.project_systems (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  area_id    uuid references public.project_areas (id) on delete set null,
  name       text not null check (char_length(btrim(name)) between 1 and 160),
  code       text check (char_length(code) <= 40),
  unique (project_id, name)
);

create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  project_id    uuid references public.projects (id) on delete cascade,
  area_id       uuid references public.project_areas (id) on delete set null,
  system_id     uuid references public.project_systems (id) on delete set null,
  discipline    text references public.disciplines (key),
  module_key    text references public.modules (key) on update cascade,
  doc_number    text check (char_length(doc_number) <= 80),
  title         text not null check (char_length(btrim(title)) between 2 and 240),
  doc_type      text not null default 'other' check (doc_type in
                  ('drawing', 'specification', 'procedure', 'form', 'report', 'submittal', 'certificate',
                   'correspondence', 'photo', 'template', 'other')),
  status        text not null default 'draft' check (status in
                  ('draft', 'in_review', 'approved', 'issued', 'as_built', 'superseded', 'void')),
  current_revision_id uuid,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index documents_org_project_idx on public.documents (org_id, project_id, discipline);
create unique index documents_number_key on public.documents (org_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), doc_number)
  where doc_number is not null;
comment on table public.documents is 'Project document register (and company-level documents/templates when project_id is null). One row per document; revisions in document_revisions.';

create table public.document_revisions (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.documents (id) on delete cascade,
  org_id       uuid not null references public.organizations (id) on delete cascade,
  revision     text not null check (char_length(btrim(revision)) between 1 and 12),
  storage_path text not null unique,
  file_name    text not null check (char_length(file_name) <= 240),
  mime_type    text not null,
  size_bytes   bigint not null check (size_bytes > 0 and size_bytes <= 262144000),
  change_note  text check (char_length(change_note) <= 1000),
  uploaded_by  uuid references auth.users (id) on delete set null,
  uploaded_at  timestamptz not null default now(),
  uploaded     boolean not null default false,
  approved_by  uuid references auth.users (id) on delete set null,
  approved_at  timestamptz,
  superseded_at timestamptz,
  unique (document_id, revision)
);
alter table public.documents add constraint documents_current_revision_fkey
  foreign key (current_revision_id) references public.document_revisions (id) on delete set null;

-- Markups belong to one revision; the viewer reads and writes them (Phase 1.3).
create table public.document_markups (
  id           uuid primary key default gen_random_uuid(),
  revision_id  uuid not null references public.document_revisions (id) on delete cascade,
  org_id       uuid not null references public.organizations (id) on delete cascade,
  page         int not null check (page >= 1),
  kind         text not null check (kind in ('pen', 'highlight', 'text', 'callout', 'cloud', 'arrow', 'line',
                 'rect', 'ellipse', 'polygon', 'measure_length', 'measure_area', 'stamp', 'signature', 'note')),
  data         jsonb not null check (pg_column_size(data) <= 65536),
  color        text check (color ~ '^#[0-9a-fA-F]{6}$'),
  comment      text check (char_length(comment) <= 2000),
  status       text not null default 'open' check (status in ('open', 'resolved', 'rejected')),
  author_id    uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index document_markups_rev_idx on public.document_markups (revision_id, page);

alter table public.projects enable row level security;
alter table public.project_areas enable row level security;
alter table public.project_systems enable row level security;
alter table public.documents enable row level security;
alter table public.document_revisions enable row level security;
alter table public.document_markups enable row level security;

create policy projects_select on public.projects for select to authenticated using (private.can_access_org(org_id));
create policy project_areas_select on public.project_areas for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and private.can_access_org(p.org_id)));
create policy project_systems_select on public.project_systems for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and private.can_access_org(p.org_id)));
create policy documents_select on public.documents for select to authenticated using (private.can_access_org(org_id));
create policy document_revisions_select on public.document_revisions for select to authenticated
  using (private.can_access_org(org_id) and uploaded);
create policy document_markups_select on public.document_markups for select to authenticated using (private.can_access_org(org_id));

revoke all on public.projects, public.project_areas, public.project_systems, public.documents,
  public.document_revisions, public.document_markups from anon, authenticated;
grant select on public.projects, public.project_areas, public.project_systems, public.documents,
  public.document_revisions, public.document_markups to authenticated;

-- Private bucket: <org_id>/<document_id>/<revision_id>/<file name>. Read by the
-- company; uploads only into a revision row that the uploader just created.
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 262144000)
on conflict (id) do nothing;
create policy "documents readable by the company" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.can_access_org(((storage.foldername(name))[1])::uuid));
-- The revision row is not readable until uploaded, so the check runs as definer.
create function private.revision_open_for_upload(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.document_revisions r
     where r.storage_path = p_path and not r.uploaded and r.uploaded_by = auth.uid()
       and r.uploaded_at > now() - interval '1 hour')
$$;
create policy "documents uploaded into an open revision" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and private.revision_open_for_upload(name));

-- Roles that may add and change project records and documents.
create function private.can_write_org(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_org_role(p_org, array['owner', 'admin', 'manager', 'inspector']::public.org_role[])
$$;

create function public.create_project(
  p_org uuid, p_name text, p_number text default null, p_client text default null,
  p_location text default null, p_industry text default null, p_starts date default null
) returns public.projects
language plpgsql security definer set search_path = '' as $$
declare v public.projects;
begin
  if not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.projects (org_id, name, number, client, location, industry_key, starts_on, created_by)
  values (p_org, btrim(p_name), nullif(btrim(coalesce(p_number, '')), ''), nullif(btrim(coalesce(p_client, '')), ''),
          nullif(btrim(coalesce(p_location, '')), ''), nullif(p_industry, ''), p_starts, auth.uid())
  returning * into v;
  perform private.audit(p_org, 'project.created', 'project', v.id::text,
    jsonb_build_object('name', v.name, 'number', v.number, 'client', v.client));
  return v;
end $$;

create function public.add_project_area(p_project uuid, p_name text, p_code text default null)
returns public.project_areas
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v public.project_areas;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.has_org_role(v_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.project_areas (project_id, name, code,
    sort_order) values (p_project, btrim(p_name), nullif(btrim(coalesce(p_code, '')), ''),
    (select coalesce(max(sort_order), 0) + 10 from public.project_areas where project_id = p_project))
  returning * into v;
  perform private.audit(v_org, 'project.area_added', 'project', p_project::text, jsonb_build_object('area', v.name));
  return v;
end $$;

create function public.add_project_system(p_project uuid, p_name text, p_area uuid default null, p_code text default null)
returns public.project_systems
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v public.project_systems;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.has_org_role(v_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_area is not null and not exists (select 1 from public.project_areas where id = p_area and project_id = p_project) then
    raise exception 'that area is not on this project' using errcode = '22023';
  end if;
  insert into public.project_systems (project_id, area_id, name, code)
  values (p_project, p_area, btrim(p_name), nullif(btrim(coalesce(p_code, '')), ''))
  returning * into v;
  perform private.audit(v_org, 'project.system_added', 'project', p_project::text, jsonb_build_object('system', v.name));
  return v;
end $$;

-- Starts a new document with its first revision, or a new revision of an
-- existing one. Returns the storage path the browser uploads the file to;
-- finish_document_revision() then marks it uploaded and makes it current.
create function public.begin_document_revision(
  p_org uuid, p_document uuid, p_title text, p_file_name text, p_mime text, p_size bigint,
  p_revision text default null, p_change_note text default null,
  p_project uuid default null, p_area uuid default null, p_system uuid default null,
  p_discipline text default null, p_module text default null, p_doc_number text default null,
  p_doc_type text default 'other'
) returns table (document_id uuid, revision_id uuid, storage_path text)
language plpgsql security definer set search_path = '' as $$
declare v_doc public.documents; v_rev uuid := gen_random_uuid(); v_label text; v_path text; v_safe text;
begin
  if not private.can_write_org(p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_document is null then
    if p_project is not null and not exists (select 1 from public.projects where id = p_project and org_id = p_org) then
      raise exception 'project not found' using errcode = '22023';
    end if;
    insert into public.documents (org_id, project_id, area_id, system_id, discipline, module_key, doc_number, title, doc_type, created_by)
    values (p_org, p_project, p_area, p_system, nullif(p_discipline, ''), nullif(p_module, ''),
            nullif(btrim(coalesce(p_doc_number, '')), ''), btrim(p_title), coalesce(nullif(p_doc_type, ''), 'other'), auth.uid())
    returning * into v_doc;
    v_label := coalesce(nullif(btrim(coalesce(p_revision, '')), ''), '0');
  else
    select * into v_doc from public.documents where id = p_document and org_id = p_org for update;
    if v_doc.id is null then raise exception 'document not found' using errcode = '22023'; end if;
    if p_revision is null or btrim(p_revision) = '' then
      raise exception 'give the new revision a number or letter' using errcode = '22023';
    end if;
    v_label := btrim(p_revision);
  end if;
  v_safe := regexp_replace(coalesce(nullif(btrim(p_file_name), ''), 'file'), '[^A-Za-z0-9._-]+', '_', 'g');
  v_path := p_org::text || '/' || v_doc.id::text || '/' || v_rev::text || '/' || left(v_safe, 120);
  insert into public.document_revisions (id, document_id, org_id, revision, storage_path, file_name, mime_type, size_bytes, change_note, uploaded_by)
  values (v_rev, v_doc.id, p_org, v_label, v_path, left(coalesce(p_file_name, 'file'), 240), coalesce(nullif(p_mime, ''), 'application/octet-stream'),
          p_size, nullif(btrim(coalesce(p_change_note, '')), ''), auth.uid());
  return query select v_doc.id, v_rev, v_path;
end $$;

create function public.finish_document_revision(p_revision uuid) returns public.documents
language plpgsql security definer set search_path = '' as $$
declare v_rev public.document_revisions; v_doc public.documents; v_prev uuid;
begin
  select * into v_rev from public.document_revisions where id = p_revision for update;
  if v_rev.id is null or v_rev.uploaded or v_rev.uploaded_by is distinct from auth.uid() or not private.can_write_org(v_rev.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'documents' and name = v_rev.storage_path) then
    raise exception 'the file has not finished uploading' using errcode = '22023';
  end if;
  select current_revision_id into v_prev from public.documents where id = v_rev.document_id for update;
  update public.document_revisions set uploaded = true where id = p_revision;
  if v_prev is not null then
    update public.document_revisions set superseded_at = now() where id = v_prev and superseded_at is null;
  end if;
  update public.documents set current_revision_id = p_revision, updated_at = now(),
         status = case when v_prev is null then status else 'draft' end
   where id = v_rev.document_id returning * into v_doc;
  perform private.audit(v_rev.org_id, case when v_prev is null then 'document.added' else 'document.revised' end,
    'document', v_doc.id::text, jsonb_build_object('title', v_doc.title, 'revision', v_rev.revision, 'note', v_rev.change_note));
  return v_doc;
end $$;

create function public.set_document_status(p_document uuid, p_status text) returns public.documents
language plpgsql security definer set search_path = '' as $$
declare v public.documents; v_old text;
begin
  select * into v from public.documents where id = p_document for update;
  if v.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  -- Approving, issuing and voiding is for managers and up; inspectors can send to review.
  if not private.has_org_role(v.org_id, case when p_status in ('draft', 'in_review')
        then array['owner', 'admin', 'manager', 'inspector']::public.org_role[]
        else array['owner', 'admin', 'manager']::public.org_role[] end) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_old := v.status;
  update public.documents set status = p_status, updated_at = now() where id = p_document returning * into v;
  if p_status = 'approved' and v.current_revision_id is not null then
    update public.document_revisions set approved_by = auth.uid(), approved_at = now() where id = v.current_revision_id;
  end if;
  perform private.audit(v.org_id, 'document.status', 'document', p_document::text,
    jsonb_build_object('title', v.title, 'from', v_old, 'to', p_status));
  return v;
end $$;

revoke all on function private.can_write_org(uuid) from public, anon, authenticated;
revoke all on function
  public.create_project(uuid, text, text, text, text, text, date),
  public.add_project_area(uuid, text, text),
  public.add_project_system(uuid, text, uuid, text),
  public.begin_document_revision(uuid, uuid, text, text, text, bigint, text, text, uuid, uuid, uuid, text, text, text, text),
  public.finish_document_revision(uuid),
  public.set_document_status(uuid, text) from public, anon;
grant execute on function
  public.create_project(uuid, text, text, text, text, text, date),
  public.add_project_area(uuid, text, text),
  public.add_project_system(uuid, text, uuid, text),
  public.begin_document_revision(uuid, uuid, text, text, text, bigint, text, text, uuid, uuid, uuid, text, text, text, text),
  public.finish_document_revision(uuid),
  public.set_document_status(uuid, text) to authenticated;
