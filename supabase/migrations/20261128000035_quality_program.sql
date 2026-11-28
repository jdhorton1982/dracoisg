-- Quality Program (2026-11-28). The company's quality manual, each project's
-- quality plan, and the inspection and test plans (ITPs) that say which
-- inspection needs which record. Manuals and plans are edited as drafts and
-- issued as numbered revisions; every issue keeps a frozen copy. ITP lines point
-- at a Draco form, so the project can show how many of the required records
-- have been signed.

-- ---------- Company quality manual ----------
create table public.quality_manuals (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null unique references public.organizations (id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 1 and 200),
  doc_no     text not null default 'QM-001' check (char_length(doc_no) <= 40),
  revision   integer not null default 0,
  status     text not null default 'draft' check (status in ('draft', 'issued')),
  sections   jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array' and pg_column_size(sections) <= 800000),
  issued_at  timestamptz,
  issued_by  uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Project quality plan ----------
create table public.quality_plans (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  project_id uuid not null unique references public.projects (id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 1 and 200),
  doc_no     text not null default 'PQP-001' check (char_length(doc_no) <= 40),
  revision   integer not null default 0,
  status     text not null default 'draft' check (status in ('draft', 'issued')),
  sections   jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array' and pg_column_size(sections) <= 800000),
  issued_at  timestamptz,
  issued_by  uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index quality_plans_org_idx on public.quality_plans (org_id);

-- Frozen copy of every issued revision of a manual or a plan.
create table public.quality_revisions (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  kind       text not null check (kind in ('manual', 'plan')),
  source_id  uuid not null,
  project_id uuid references public.projects (id) on delete cascade,
  revision   integer not null,
  title      text not null,
  doc_no     text not null,
  sections   jsonb not null,
  note       text check (char_length(note) <= 500),
  issued_by  uuid references auth.users (id) on delete set null,
  issued_at  timestamptz not null default now(),
  unique (kind, source_id, revision)
);
create index quality_revisions_org_idx on public.quality_revisions (org_id);
create index quality_revisions_project_idx on public.quality_revisions (project_id);

-- ---------- Inspection and test plans ----------
create table public.quality_itps (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  module_key  text references public.modules (key) on update cascade,
  number      text not null check (char_length(btrim(number)) between 1 and 40),
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  revision    integer not null default 0,
  status      text not null default 'draft' check (status in ('draft', 'approved')),
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, number)
);
create index quality_itps_org_idx on public.quality_itps (org_id);

create table public.quality_itp_items (
  id               uuid primary key default gen_random_uuid(),
  itp_id           uuid not null references public.quality_itps (id) on delete cascade,
  org_id           uuid not null references public.organizations (id) on delete cascade,
  project_id       uuid not null references public.projects (id) on delete cascade,
  seq              integer not null default 0,
  activity         text not null default '' check (char_length(activity) <= 300),
  reference        text not null default '' check (char_length(reference) <= 300),
  acceptance       text not null default '' check (char_length(acceptance) <= 600),
  frequency        text not null default '' check (char_length(frequency) <= 120),
  form_key         text check (char_length(form_key) <= 80),     -- the form that proves it (library key or creator template id)
  form_name        text check (char_length(form_name) <= 160),
  contractor_point text not null default '' check (contractor_point in ('', 'H', 'W', 'R', 'S')),
  client_point     text not null default '' check (client_point in ('', 'H', 'W', 'R', 'S')),
  third_point      text not null default '' check (third_point in ('', 'H', 'W', 'R', 'S')),
  required_count   integer not null default 1 check (required_count between 0 and 100000),
  created_at       timestamptz not null default now()
);
create index quality_itp_items_itp_idx on public.quality_itp_items (itp_id, seq);
create index quality_itp_items_org_idx on public.quality_itp_items (org_id);
create index quality_itp_items_project_idx on public.quality_itp_items (project_id);

-- ---------- Access ----------
alter table public.quality_manuals   enable row level security;
alter table public.quality_plans     enable row level security;
alter table public.quality_revisions enable row level security;
alter table public.quality_itps      enable row level security;
alter table public.quality_itp_items enable row level security;

create function private.quality_org_edit(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, 'quality_program')
     and private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[])
$$;
create function private.quality_project_read(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, 'quality_program') and private.can_read_project(p_project)
$$;
create function private.quality_project_write(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, 'quality_program')
     and exists (select 1 from public.projects where id = p_project and org_id = p_org)
     and private.can_write_project(p_project)
$$;

-- Manual: everyone in the company reads it; owners, admins and managers edit the draft.
create policy quality_manuals_select on public.quality_manuals for select to authenticated
  using (public.org_has_module(org_id, 'quality_program') and private.can_access_org(org_id));
create policy quality_manuals_insert on public.quality_manuals for insert to authenticated with check (private.quality_org_edit(org_id));
create policy quality_manuals_update on public.quality_manuals for update to authenticated
  using (private.quality_org_edit(org_id)) with check (private.quality_org_edit(org_id));
revoke all on public.quality_manuals from public, anon, authenticated;
grant select on public.quality_manuals to authenticated;
grant insert (org_id, title, doc_no, sections) on public.quality_manuals to authenticated;
grant update (title, doc_no, sections) on public.quality_manuals to authenticated;

create policy quality_plans_select on public.quality_plans for select to authenticated using (private.quality_project_read(org_id, project_id));
create policy quality_plans_insert on public.quality_plans for insert to authenticated with check (private.quality_project_write(org_id, project_id));
create policy quality_plans_update on public.quality_plans for update to authenticated
  using (private.quality_project_write(org_id, project_id)) with check (private.quality_project_write(org_id, project_id));
revoke all on public.quality_plans from public, anon, authenticated;
grant select on public.quality_plans to authenticated;
grant insert (org_id, project_id, title, doc_no, sections) on public.quality_plans to authenticated;
grant update (title, doc_no, sections) on public.quality_plans to authenticated;

create policy quality_revisions_select on public.quality_revisions for select to authenticated
  using (public.org_has_module(org_id, 'quality_program')
     and case when project_id is null then private.can_access_org(org_id) else private.can_read_project(project_id) end);
revoke all on public.quality_revisions from public, anon, authenticated;
grant select on public.quality_revisions to authenticated;

create policy quality_itps_select on public.quality_itps for select to authenticated using (private.quality_project_read(org_id, project_id));
create policy quality_itps_insert on public.quality_itps for insert to authenticated with check (private.quality_project_write(org_id, project_id));
create policy quality_itps_update on public.quality_itps for update to authenticated
  using (private.quality_project_write(org_id, project_id)) with check (private.quality_project_write(org_id, project_id));
create policy quality_itps_delete on public.quality_itps for delete to authenticated
  using (private.quality_project_write(org_id, project_id) and (created_by = auth.uid() or private.can_manage_project(project_id)));
revoke all on public.quality_itps from public, anon, authenticated;
grant select, delete on public.quality_itps to authenticated;
grant insert (org_id, project_id, module_key, number, title) on public.quality_itps to authenticated;
grant update (module_key, number, title) on public.quality_itps to authenticated;

create policy quality_itp_items_select on public.quality_itp_items for select to authenticated using (private.quality_project_read(org_id, project_id));
create policy quality_itp_items_insert on public.quality_itp_items for insert to authenticated
  with check (private.quality_project_write(org_id, project_id)
    and exists (select 1 from public.quality_itps i where i.id = itp_id and i.project_id = quality_itp_items.project_id and i.org_id = quality_itp_items.org_id));
create policy quality_itp_items_update on public.quality_itp_items for update to authenticated
  using (private.quality_project_write(org_id, project_id)) with check (private.quality_project_write(org_id, project_id));
create policy quality_itp_items_delete on public.quality_itp_items for delete to authenticated using (private.quality_project_write(org_id, project_id));
revoke all on public.quality_itp_items from public, anon, authenticated;
grant select, delete on public.quality_itp_items to authenticated;
grant insert (itp_id, org_id, project_id, seq, activity, reference, acceptance, frequency, form_key, form_name, contractor_point, client_point, third_point, required_count)
  on public.quality_itp_items to authenticated;
grant update (seq, activity, reference, acceptance, frequency, form_key, form_name, contractor_point, client_point, third_point, required_count)
  on public.quality_itp_items to authenticated;

-- ---------- Keeping status honest ----------
-- Editing an issued manual or plan puts it back to draft until it is issued again.
create function private.quality_doc_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if new.title is distinct from old.title or new.doc_no is distinct from old.doc_no or new.sections is distinct from old.sections then
    new.status := 'draft'; new.updated_by := auth.uid();
  end if;
  return new;
end $$;
create trigger quality_manuals_touch before update on public.quality_manuals for each row execute function private.quality_doc_touch();
create trigger quality_plans_touch   before update on public.quality_plans   for each row execute function private.quality_doc_touch();

-- Changing an approved ITP (its heading or any line) puts it back to draft.
create function private.quality_itp_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if new.title is distinct from old.title or new.number is distinct from old.number or new.module_key is distinct from old.module_key then new.status := 'draft'; end if;
  return new;
end $$;
create trigger quality_itps_touch before update on public.quality_itps for each row execute function private.quality_itp_touch();

create function private.quality_item_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.quality_itps set status = 'draft', updated_at = now()
   where id = coalesce(new.itp_id, old.itp_id) and status = 'approved';
  return coalesce(new, old);
end $$;
create trigger quality_itp_items_touch after insert or update or delete on public.quality_itp_items for each row execute function private.quality_item_touch();

-- ---------- Issue and approve ----------
create function public.issue_quality_doc(p_kind text, p_id uuid, p_note text default null)
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_project uuid; v_title text; v_doc text; v_sections jsonb; v_rev integer; v_status text;
begin
  if p_kind = 'manual' then
    select org_id, null::uuid, title, doc_no, sections, revision, status into v_org, v_project, v_title, v_doc, v_sections, v_rev, v_status
      from public.quality_manuals where id = p_id for update;
    if v_org is null or not private.quality_org_edit(v_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  elsif p_kind = 'plan' then
    select org_id, project_id, title, doc_no, sections, revision, status into v_org, v_project, v_title, v_doc, v_sections, v_rev, v_status
      from public.quality_plans where id = p_id for update;
    if v_org is null or not public.org_has_module(v_org, 'quality_program') or not private.can_manage_project(v_project) then
      raise exception 'not allowed' using errcode = '42501'; end if;
  else raise exception 'unknown kind' using errcode = '22023';
  end if;
  if v_status = 'issued' then raise exception 'nothing has changed since revision % was issued', v_rev using errcode = '22023'; end if;
  if jsonb_array_length(v_sections) = 0 then raise exception 'add at least one section before issuing' using errcode = '22023'; end if;
  v_rev := case when exists (select 1 from public.quality_revisions where kind = p_kind and source_id = p_id) then v_rev + 1 else 0 end;
  insert into public.quality_revisions (org_id, kind, source_id, project_id, revision, title, doc_no, sections, note, issued_by)
  values (v_org, p_kind, p_id, v_project, v_rev, v_title, v_doc, v_sections, nullif(left(btrim(coalesce(p_note, '')), 500), ''), auth.uid());
  if p_kind = 'manual' then
    update public.quality_manuals set revision = v_rev, status = 'issued', issued_at = now(), issued_by = auth.uid() where id = p_id;
  else
    update public.quality_plans set revision = v_rev, status = 'issued', issued_at = now(), issued_by = auth.uid() where id = p_id;
  end if;
  perform private.audit(v_org, 'quality.' || p_kind || '_issued', case when p_kind = 'manual' then 'organization' else 'project' end,
    coalesce(v_project::text, v_org::text), jsonb_build_object('title', v_title, 'doc_no', v_doc, 'revision', v_rev));
  return v_rev;
end $$;
revoke all on function public.issue_quality_doc(text, uuid, text) from public, anon;
grant execute on function public.issue_quality_doc(text, uuid, text) to authenticated;

create function public.approve_quality_itp(p_id uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_project uuid; v_rev integer; v_status text; v_title text; v_no text; v_first boolean;
begin
  select org_id, project_id, revision, status, title, number, approved_at is null into v_org, v_project, v_rev, v_status, v_title, v_no, v_first
    from public.quality_itps where id = p_id for update;
  if v_org is null or not public.org_has_module(v_org, 'quality_program') or not private.can_manage_project(v_project) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  if v_status = 'approved' then raise exception 'this ITP is already approved' using errcode = '22023'; end if;
  if not exists (select 1 from public.quality_itp_items where itp_id = p_id) then raise exception 'add at least one line before approving' using errcode = '22023'; end if;
  v_rev := case when v_first then 0 else v_rev + 1 end;
  update public.quality_itps set revision = v_rev, status = 'approved', approved_at = now(), approved_by = auth.uid() where id = p_id;
  perform private.audit(v_org, 'quality.itp_approved', 'project', v_project::text, jsonb_build_object('number', v_no, 'title', v_title, 'revision', v_rev));
  return v_rev;
end $$;
revoke all on function public.approve_quality_itp(uuid) from public, anon;
grant execute on function public.approve_quality_itp(uuid) to authenticated;

update public.modules set description = 'The company quality manual, project quality plans and inspection and test plans, tied to the forms that prove each inspection.'
 where key = 'quality_program';
