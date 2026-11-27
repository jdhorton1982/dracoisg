-- Project-level access (decided 2026-11-27).
-- Owners, admins and managers of a company see every project. Everyone else
-- (inspectors, auditors, viewers) sees only the projects an admin assigns them
-- to, with the role the admin gives them ON THAT PROJECT — up to admin. A
-- project role higher than the company role wins on that project (e.g. a
-- company inspector who is the project's manager sees its billing).

create function private.role_rank(r public.org_role) returns integer
language sql immutable set search_path = '' as $$
  select case r when 'owner' then 6 when 'admin' then 5 when 'manager' then 4
                when 'inspector' then 3 when 'auditor' then 2 when 'viewer' then 1 else 0 end
$$;

alter table public.project_members add column role public.org_role not null default 'inspector'
  check (role <> 'owner');

-- Effective role of the signed-in user on a project (null = no access).
create function private.project_role(p_project uuid) returns public.org_role
language sql stable security definer set search_path = '' as $$
  select case
           when o.r is null or not private.mfa_ok(p.org_id) then null
           when private.role_rank(o.r) >= 4 then
             case when pm.role is not null and private.role_rank(pm.role) > private.role_rank(o.r) then pm.role else o.r end
           else pm.role
         end
    from public.projects p
    cross join lateral (select private.org_role_of(p.org_id) as r) o
    left join public.project_members pm on pm.project_id = p.id and pm.user_id = auth.uid()
   where p.id = p_project
$$;
create function private.can_read_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.project_role(p_project) is not null $$;
create function private.can_write_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(private.role_rank(private.project_role(p_project)) >= 3, false) $$;
create function private.can_manage_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(private.role_rank(private.project_role(p_project)) >= 4, false) $$;
create function private.can_admin_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(private.role_rank(private.project_role(p_project)) >= 5, false) $$;

-- Documents: company-level documents follow the company role; project documents the project role.
create function private.document_role(p_document uuid) returns public.org_role
language sql stable security definer set search_path = '' as $$
  select case when d.project_id is null
              then case when private.can_access_org(d.org_id) then private.org_role_of(d.org_id) end
              else private.project_role(d.project_id) end
    from public.documents d where d.id = p_document
$$;
create function private.revision_role(p_revision uuid) returns public.org_role
language sql stable security definer set search_path = '' as $$
  select private.document_role(r.document_id) from public.document_revisions r where r.id = p_revision
$$;

-- The UI asks for its own effective role on a project.
create function public.my_project_role(p_project uuid) returns public.org_role
language sql stable security definer set search_path = '' as $$ select private.project_role(p_project) $$;

revoke all on function private.role_rank(public.org_role), private.project_role(uuid), private.can_read_project(uuid),
  private.can_write_project(uuid), private.can_manage_project(uuid), private.can_admin_project(uuid),
  private.document_role(uuid), private.revision_role(uuid) from public, anon;
grant execute on function private.role_rank(public.org_role), private.project_role(uuid), private.can_read_project(uuid),
  private.can_write_project(uuid), private.can_manage_project(uuid), private.can_admin_project(uuid),
  private.document_role(uuid), private.revision_role(uuid) to authenticated;
revoke all on function public.my_project_role(uuid) from public, anon;
grant execute on function public.my_project_role(uuid) to authenticated;

-- ------------------------------------------------------------ policies
drop policy projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated using (private.can_read_project(id));
drop policy project_areas_select on public.project_areas;
create policy project_areas_select on public.project_areas for select to authenticated using (private.can_read_project(project_id));
drop policy project_systems_select on public.project_systems;
create policy project_systems_select on public.project_systems for select to authenticated using (private.can_read_project(project_id));

-- Field records: read on the project, written by inspector-level and up on the project, deleted by project managers.
do $$
declare t text;
begin
  foreach t in array array['pm_records', 'bid_packages', 'timesheets'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format('drop policy %I on public.%I', t || '_insert', t);
    execute format('drop policy %I on public.%I', t || '_update', t);
    execute format('drop policy %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.can_read_project(project_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_write_project(project_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_write_project(project_id)) with check (private.can_write_project(project_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_project(project_id))', t || '_delete', t);
  end loop;
  -- Money on a project: manager role on that project.
  foreach t in array array['sov_lines', 'pay_apps', 'cert_payrolls'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format('drop policy %I on public.%I', t || '_insert', t);
    execute format('drop policy %I on public.%I', t || '_update', t);
    execute format('drop policy %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.can_manage_project(project_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_manage_project(project_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_project(project_id))', t || '_delete', t);
  end loop;
end $$;

-- Estimates may have no project yet (bids): then the company manager rule.
drop policy estimates_select on public.estimates; drop policy estimates_insert on public.estimates;
drop policy estimates_update on public.estimates; drop policy estimates_delete on public.estimates;
create policy estimates_select on public.estimates for select to authenticated
  using (case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end);
create policy estimates_insert on public.estimates for insert to authenticated
  with check (case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end);
create policy estimates_update on public.estimates for update to authenticated
  using (case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end)
  with check (case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end);
create policy estimates_delete on public.estimates for delete to authenticated
  using (case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end);

-- Project team: everyone on the project sees it; project admins (and company owners/admins) set it.
drop policy project_members_select on public.project_members; drop policy project_members_insert on public.project_members;
drop policy project_members_update on public.project_members; drop policy project_members_delete on public.project_members;
create policy project_members_select on public.project_members for select to authenticated using (private.can_read_project(project_id));
create policy project_members_insert on public.project_members for insert to authenticated
  with check (private.can_admin_project(project_id) and private.is_member_of(org_id, user_id));
create policy project_members_update on public.project_members for update to authenticated
  using (private.can_admin_project(project_id)) with check (private.can_admin_project(project_id));
create policy project_members_delete on public.project_members for delete to authenticated using (private.can_admin_project(project_id));

-- Nobody grants a project role above their own on that project, and members must be in the project's company.
create function private.project_member_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.org_id is distinct from (select org_id from public.projects where id = new.project_id) then
    raise exception 'member must belong to the project''s company' using errcode = '42501';
  end if;
  if private.role_rank(new.role) > private.role_rank(private.project_role(new.project_id)) then
    raise exception 'you cannot give a role above your own on this project' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger project_members_role_guard before insert or update on public.project_members
  for each row execute function private.project_member_guard();

-- Documents, revisions, markups, replies, files.
drop policy documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated using (private.document_role(id) is not null);
drop policy document_revisions_select on public.document_revisions;
create policy document_revisions_select on public.document_revisions for select to authenticated
  using (uploaded and private.document_role(document_id) is not null);
drop policy document_markups_select on public.document_markups; drop policy document_markups_insert on public.document_markups;
drop policy document_markups_update on public.document_markups; drop policy document_markups_delete on public.document_markups;
create policy document_markups_select on public.document_markups for select to authenticated using (private.revision_role(revision_id) is not null);
create policy document_markups_insert on public.document_markups for insert to authenticated
  with check (coalesce(private.role_rank(private.revision_role(revision_id)) >= 3, false));
create policy document_markups_update on public.document_markups for update to authenticated
  using (coalesce(private.role_rank(private.revision_role(revision_id)) >= 3, false))
  with check (coalesce(private.role_rank(private.revision_role(revision_id)) >= 3, false));
create policy document_markups_delete on public.document_markups for delete to authenticated
  using (author_id = auth.uid() or coalesce(private.role_rank(private.revision_role(revision_id)) >= 4, false));
drop policy markup_replies_select on public.document_markup_replies; drop policy markup_replies_insert on public.document_markup_replies;
create policy markup_replies_select on public.document_markup_replies for select to authenticated
  using (exists (select 1 from public.document_markups m where m.id = markup_id and private.revision_role(m.revision_id) is not null));
create policy markup_replies_insert on public.document_markup_replies for insert to authenticated
  with check (author_id = auth.uid() and exists (select 1 from public.document_markups m where m.id = markup_id
    and m.org_id = document_markup_replies.org_id and coalesce(private.role_rank(private.revision_role(m.revision_id)) >= 3, false)));
drop policy "documents readable by the company" on storage.objects;
create policy "documents readable by project access" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.document_role(((storage.foldername(name))[2])::uuid) is not null);

-- ---------------------------------------------- functions that checked company roles
create or replace function public.update_project_pm(p_project uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.can_manage_project(p_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;
  update public.projects set
    name            = coalesce(p_patch->>'name', name),
    number          = case when p_patch ? 'number' then p_patch->>'number' else number end,
    client          = case when p_patch ? 'client' then p_patch->>'client' else client end,
    location        = case when p_patch ? 'location' then p_patch->>'location' else location end,
    phase           = coalesce(p_patch->>'phase', phase),
    status          = case coalesce(p_patch->>'phase', phase)
                        when 'Lead' then 'bidding' when 'Bidding' then 'bidding'
                        when 'Complete' then 'complete' when 'Lost' then 'archived'
                        when 'No Bid' then 'archived' else 'active' end,
    project_type    = case when p_patch ? 'project_type' then p_patch->>'project_type' else project_type end,
    contract_amount = case when p_patch ? 'contract_amount' then (p_patch->>'contract_amount')::numeric else contract_amount end,
    retainage_pct   = case when p_patch ? 'retainage_pct' then (p_patch->>'retainage_pct')::numeric else retainage_pct end,
    duration_days   = case when p_patch ? 'duration_days' then (p_patch->>'duration_days')::integer else duration_days end,
    ntp_on          = case when p_patch ? 'ntp_on' then (p_patch->>'ntp_on')::date else ntp_on end,
    substantial_on  = case when p_patch ? 'substantial_on' then (p_patch->>'substantial_on')::date else substantial_on end,
    details         = case when p_patch ? 'details' and jsonb_typeof(p_patch->'details') = 'object'
                        then details || (p_patch->'details') else details end,
    updated_at      = now()
  where id = p_project;
  perform private.audit(v_org, 'project.updated', 'project', p_project::text,
    jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_object_keys(p_patch) k)));
end $$;

create or replace function public.add_project_area(p_project uuid, p_name text, p_code text default null)
returns public.project_areas
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v public.project_areas;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.can_manage_project(p_project) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.project_areas (project_id, name, code, sort_order)
  values (p_project, btrim(p_name), nullif(btrim(coalesce(p_code, '')), ''),
    (select coalesce(max(sort_order), 0) + 10 from public.project_areas where project_id = p_project))
  returning * into v;
  perform private.audit(v_org, 'project.area_added', 'project', p_project::text, jsonb_build_object('area', v.name));
  return v;
end $$;

create or replace function public.add_project_system(p_project uuid, p_name text, p_area uuid default null, p_code text default null)
returns public.project_systems
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v public.project_systems;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.can_manage_project(p_project) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_area is not null and not exists (select 1 from public.project_areas where id = p_area and project_id = p_project) then
    raise exception 'that area is not on this project' using errcode = '22023';
  end if;
  insert into public.project_systems (project_id, area_id, name, code)
  values (p_project, p_area, btrim(p_name), nullif(btrim(coalesce(p_code, '')), ''))
  returning * into v;
  perform private.audit(v_org, 'project.system_added', 'project', p_project::text, jsonb_build_object('system', v.name));
  return v;
end $$;

create or replace function public.begin_document_revision(
  p_org uuid, p_document uuid, p_title text, p_file_name text, p_mime text, p_size bigint,
  p_revision text default null, p_change_note text default null,
  p_project uuid default null, p_area uuid default null, p_system uuid default null,
  p_discipline text default null, p_module text default null, p_doc_number text default null,
  p_doc_type text default 'other'
) returns table (document_id uuid, revision_id uuid, storage_path text)
language plpgsql security definer set search_path = '' as $$
declare v_doc public.documents; v_rev uuid := gen_random_uuid(); v_label text; v_path text; v_safe text;
begin
  if p_document is null then
    if p_project is not null then
      if not exists (select 1 from public.projects where id = p_project and org_id = p_org) then
        raise exception 'project not found' using errcode = '22023';
      end if;
      if not private.can_write_project(p_project) then raise exception 'not allowed' using errcode = '42501'; end if;
    elsif not private.can_write_org(p_org) then raise exception 'not allowed' using errcode = '42501';
    end if;
    insert into public.documents (org_id, project_id, area_id, system_id, discipline, module_key, doc_number, title, doc_type, created_by)
    values (p_org, p_project, p_area, p_system, nullif(p_discipline, ''), nullif(p_module, ''),
            nullif(btrim(coalesce(p_doc_number, '')), ''), btrim(p_title), coalesce(nullif(p_doc_type, ''), 'other'), auth.uid())
    returning * into v_doc;
    v_label := coalesce(nullif(btrim(coalesce(p_revision, '')), ''), '0');
  else
    select * into v_doc from public.documents where id = p_document and org_id = p_org for update;
    if v_doc.id is null then raise exception 'document not found' using errcode = '22023'; end if;
    if not coalesce(private.role_rank(private.document_role(v_doc.id)) >= 3, false) then raise exception 'not allowed' using errcode = '42501'; end if;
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

create or replace function public.finish_document_revision(p_revision uuid) returns public.documents
language plpgsql security definer set search_path = '' as $$
declare v_rev public.document_revisions; v_doc public.documents; v_prev uuid;
begin
  select * into v_rev from public.document_revisions where id = p_revision for update;
  if v_rev.id is null or v_rev.uploaded or v_rev.uploaded_by is distinct from auth.uid()
     or not coalesce(private.role_rank(private.document_role(v_rev.document_id)) >= 3, false) then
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

create or replace function public.set_document_status(p_document uuid, p_status text) returns public.documents
language plpgsql security definer set search_path = '' as $$
declare v public.documents; v_old text; v_rank integer;
begin
  select * into v from public.documents where id = p_document for update;
  if v.id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  v_rank := coalesce(private.role_rank(private.document_role(p_document)), 0);
  if v_rank < (case when p_status in ('draft', 'in_review') then 3 else 4 end) then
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

-- Approvals in the record guard follow the project role.
create or replace function private.pm_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb;
  v_proj uuid;
  v_proj_org uuid;
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    v_old := to_jsonb(old);
    if new.org_id is distinct from old.org_id
       or (v_new ? 'project_id' and (v_new->>'project_id') is distinct from (v_old->>'project_id')
           and tg_table_name <> 'estimates') then
      raise exception 'records cannot move to another company or project' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();

  v_proj := nullif(v_new->>'project_id', '')::uuid;
  if v_proj is not null then
    select org_id into v_proj_org from public.projects where id = v_proj;
    if v_proj_org is distinct from new.org_id then
      raise exception 'project belongs to another company' using errcode = '42501';
    end if;
  end if;

  if tg_table_name = 'pm_records' and v_new->>'kind' = 'change'
     and v_new->>'status' in ('Approved', 'Executed')
     and (tg_op = 'INSERT' or v_old->>'status' is distinct from v_new->>'status')
     and not private.can_manage_project(v_proj) then
    raise exception 'a manager must approve or execute a change' using errcode = '42501';
  end if;
  if tg_table_name = 'timesheets' then
    if v_new->>'status' = 'Approved'
       and (tg_op = 'INSERT' or v_old->>'status' is distinct from 'Approved') then
      if not private.can_manage_project(v_proj) then
        raise exception 'a manager must approve timesheets' using errcode = '42501';
      end if;
      new.approved_by := auth.uid();
      new.approved_at := now();
    elsif tg_op = 'UPDATE' and v_old->>'status' = 'Approved' and not private.can_manage_project(v_proj) then
      raise exception 'approved timesheets are locked' using errcode = '42501';
    elsif v_new->>'status' <> 'Approved' then
      new.approved_by := null;
      new.approved_at := null;
    end if;
  end if;
  if tg_table_name = 'pay_apps' and tg_op = 'UPDATE' and v_old->>'status' <> 'Draft'
     and ((to_jsonb(new) - 'status' - 'updated_at') is distinct from (v_old - 'status' - 'updated_at')) then
    raise exception 'submitted pay applications are locked' using errcode = '42501';
  end if;
  return new;
end $$;
