-- Form engine: filled forms (Safety base module, Creator forms, and later the
-- QC modules' forms). A record keeps a snapshot of the form it was filled on
-- (library form version or Creator template version), its values, a computed
-- result (pass / fail), signatures, and — once signed and locked — the PDF
-- filed in the document register. Locked records can't be changed; a manager
-- can void one (it stays on file).

create table public.form_records (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  project_id       uuid references public.projects (id) on delete cascade,
  module_key       text references public.modules (key) on update cascade,
  template_source  text not null check (template_source in ('library', 'creator')),
  template_key     text not null check (char_length(template_key) <= 80),   -- library key or creator template id
  template_name    text not null check (char_length(template_name) <= 160),
  template_version text not null default '1' check (char_length(template_version) <= 20),
  schema           jsonb not null check (jsonb_typeof(schema) = 'object' and pg_column_size(schema) <= 262144),
  number           text not null check (char_length(number) <= 40),
  title            text check (char_length(title) <= 240),
  record_date      date not null default current_date,
  status           text not null default 'draft' check (status in ('draft', 'submitted', 'locked', 'void')),
  result           text check (result in ('pass', 'fail', 'n/a')),
  data             jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 524288),
  signatures       jsonb not null default '[]'::jsonb check (jsonb_typeof(signatures) = 'array'),
  document_id      uuid references public.documents (id) on delete set null,
  locked_at        timestamptz,
  locked_by        uuid references auth.users (id) on delete set null,
  void_reason      text check (char_length(void_reason) <= 500),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index form_records_number_key on public.form_records
  (org_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), template_key, number);
create index form_records_project_idx on public.form_records (project_id, module_key, status);
create index form_records_org_idx on public.form_records (org_id, module_key, record_date desc);

-- Read: project forms by project access; company-level forms by company access.
create function private.form_read(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_project is null then private.can_access_org(p_org) else private.can_read_project(p_project) end
$$;
create function private.form_write(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_project is null then private.can_write_org(p_org) else private.can_write_project(p_project) end
$$;
revoke all on function private.form_read(uuid, uuid), private.form_write(uuid, uuid) from public, anon;
grant execute on function private.form_read(uuid, uuid), private.form_write(uuid, uuid) to authenticated;

create function private.form_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.project_id is not null and new.org_id is distinct from (select org_id from public.projects where id = new.project_id) then
    raise exception 'project belongs to another company' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_at := now(); new.status := 'draft';
    new.signatures := '[]'::jsonb; new.locked_at := null; new.locked_by := null; new.document_id := null;
  else
    if new.org_id is distinct from old.org_id or new.project_id is distinct from old.project_id
       or new.template_key is distinct from old.template_key or new.schema is distinct from old.schema then
      raise exception 'a form cannot move or change its template' using errcode = '42501';
    end if;
    if old.status in ('locked', 'void') then
      raise exception 'this form is signed and locked' using errcode = '42501';
    end if;
    -- Signatures, locking and voiding only through the functions below.
    if current_setting('draco.form_rpc', true) is distinct from 'on' and
       (new.signatures is distinct from old.signatures or new.status in ('locked', 'void')
        or new.document_id is distinct from old.document_id or new.locked_at is distinct from old.locked_at) then
      raise exception 'sign and lock forms with the Sign and Lock buttons' using errcode = '42501';
    end if;
    -- Changing values after someone signed clears the signatures.
    if new.data is distinct from old.data and jsonb_array_length(old.signatures) > 0
       and current_setting('draco.form_rpc', true) is distinct from 'on' then
      new.signatures := '[]'::jsonb; new.status := 'draft';
    end if;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger form_records_guard before insert or update on public.form_records for each row execute function private.form_guard();
create trigger form_records_audit after insert or update or delete on public.form_records for each row execute function private.pm_audit();

alter table public.form_records enable row level security;
create policy form_records_select on public.form_records for select to authenticated using (private.form_read(org_id, project_id));
create policy form_records_insert on public.form_records for insert to authenticated with check (private.form_write(org_id, project_id));
create policy form_records_update on public.form_records for update to authenticated
  using (private.form_write(org_id, project_id)) with check (private.form_write(org_id, project_id));
create policy form_records_delete on public.form_records for delete to authenticated
  using (status = 'draft' and (created_by = auth.uid() or
    case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end));
revoke all on public.form_records from anon, authenticated;
grant select, insert, update, delete on public.form_records to authenticated;

-- Sign one signature field. Anyone with read access may sign a witness field
-- (client, third party); other signature fields need write access. A hold
-- point must be released by someone other than the person who filled the form.
create function public.sign_form(p_record uuid, p_field text, p_name text)
returns public.form_records language plpgsql security definer set search_path = '' as $$
declare v public.form_records; f jsonb; v_witness boolean; v_kind text;
begin
  select * into v from public.form_records where id = p_record for update;
  if v.id is null or not private.form_read(v.org_id, v.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status in ('locked', 'void') then raise exception 'this form is already locked' using errcode = '42501'; end if;
  select x into f from jsonb_array_elements(v.schema -> 'fields') x where x ->> 'id' = p_field;
  v_kind := f ->> 'type';
  if f is null or v_kind not in ('signature', 'hold_point') then raise exception 'not a signature field' using errcode = '22023'; end if;
  v_witness := coalesce((f ->> 'witness')::boolean, false) or v_kind = 'hold_point';
  if not v_witness and not private.form_write(v.org_id, v.project_id) then
    raise exception 'your role cannot sign this form' using errcode = '42501';
  end if;
  if v_kind = 'hold_point' and v.created_by = auth.uid() then
    raise exception 'a hold point is released by someone other than the person who filled the form' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'type your name to sign' using errcode = '22023'; end if;
  perform set_config('draco.form_rpc', 'on', true);
  update public.form_records set
    signatures = (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements(v.signatures) s where s ->> 'field' <> p_field)
      || jsonb_build_array(jsonb_build_object('field', p_field, 'name', left(btrim(p_name), 120), 'user_id', auth.uid(),
           'at', now(), 'aal', private.session_aal(), 'role', private.project_role_or_org(v.org_id, v.project_id))),
    status = case when status = 'draft' then 'submitted' else status end
  where id = p_record returning * into v;
  perform set_config('draco.form_rpc', 'off', true);
  perform private.audit(v.org_id, 'form.signed', 'form_record', v.id::text, jsonb_build_object('field', p_field, 'form', v.template_name, 'number', v.number));
  return v;
end $$;

create function private.project_role_or_org(p_org uuid, p_project uuid) returns text
language sql stable security definer set search_path = '' as $$
  select (case when p_project is null then private.org_role_of(p_org) else private.project_role(p_project) end)::text
$$;
revoke all on function private.project_role_or_org(uuid, uuid) from public, anon;
grant execute on function private.project_role_or_org(uuid, uuid) to authenticated;

-- Lock after the PDF has been filed in the register. Every required signature must be present.
create function public.lock_form(p_record uuid, p_document uuid, p_result text)
returns public.form_records language plpgsql security definer set search_path = '' as $$
declare v public.form_records; missing int;
begin
  select * into v from public.form_records where id = p_record for update;
  if v.id is null or not private.form_write(v.org_id, v.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status in ('locked', 'void') then raise exception 'already locked' using errcode = '42501'; end if;
  select count(*) into missing from jsonb_array_elements(v.schema -> 'fields') f
   where f ->> 'type' in ('signature', 'hold_point') and coalesce((f ->> 'required')::boolean, true)
     and not exists (select 1 from jsonb_array_elements(v.signatures) s where s ->> 'field' = f ->> 'id');
  if missing > 0 then raise exception '% signature(s) still needed before locking', missing using errcode = '22023'; end if;
  if p_document is not null and not exists (select 1 from public.documents d where d.id = p_document and d.org_id = v.org_id) then
    raise exception 'document not found' using errcode = '22023';
  end if;
  perform set_config('draco.form_rpc', 'on', true);
  update public.form_records set status = 'locked', document_id = p_document, locked_at = now(), locked_by = auth.uid(),
    result = case when p_result in ('pass', 'fail', 'n/a') then p_result else result end
   where id = p_record returning * into v;
  perform set_config('draco.form_rpc', 'off', true);
  perform private.audit(v.org_id, 'form.locked', 'form_record', v.id::text, jsonb_build_object('form', v.template_name, 'number', v.number, 'result', v.result));
  return v;
end $$;

create function public.void_form(p_record uuid, p_reason text)
returns public.form_records language plpgsql security definer set search_path = '' as $$
declare v public.form_records;
begin
  select * into v from public.form_records where id = p_record for update;
  if v.id is null or not (case when v.project_id is null then private.can_manage_org(v.org_id) else private.can_manage_project(v.project_id) end) then
    raise exception 'a manager can void forms' using errcode = '42501';
  end if;
  perform set_config('draco.form_rpc', 'on', true);
  update public.form_records set status = 'void', void_reason = left(coalesce(p_reason, ''), 500) where id = p_record returning * into v;
  perform set_config('draco.form_rpc', 'off', true);
  perform private.audit(v.org_id, 'form.voided', 'form_record', v.id::text, jsonb_build_object('reason', p_reason));
  return v;
end $$;

revoke all on function public.sign_form(uuid, text, text), public.lock_form(uuid, uuid, text), public.void_form(uuid, text) from public, anon;
grant execute on function public.sign_form(uuid, text, text), public.lock_form(uuid, uuid, text), public.void_form(uuid, text) to authenticated;

-- Company logo for forms and documents (Creator). Private bucket, readable by the company.
alter table public.organizations add column logo_path text check (char_length(logo_path) <= 300);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', false, 2097152, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;
create policy "branding readable by the company" on storage.objects for select to authenticated
  using (bucket_id = 'branding' and private.can_access_org(((storage.foldername(name))[1])::uuid));
create policy "branding written by owners and admins" on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and private.has_org_role(((storage.foldername(name))[1])::uuid, array['owner', 'admin']::public.org_role[]));
create policy "branding replaced by owners and admins" on storage.objects for update to authenticated
  using (bucket_id = 'branding' and private.has_org_role(((storage.foldername(name))[1])::uuid, array['owner', 'admin']::public.org_role[]));
create policy "branding removed by owners and admins" on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and private.has_org_role(((storage.foldername(name))[1])::uuid, array['owner', 'admin']::public.org_role[]));

create function public.set_org_logo(p_org uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> p_org::text then raise exception 'bad path' using errcode = '22023'; end if;
  update public.organizations set logo_path = p_path, updated_at = now() where id = p_org;
  perform private.audit(p_org, 'org.logo', 'organization', p_org::text, jsonb_build_object('set', p_path is not null));
end $$;
revoke all on function public.set_org_logo(uuid, text) from public, anon;
grant execute on function public.set_org_logo(uuid, text) to authenticated;

-- Creator forms may carry acceptance limits and help text; add the witness flag and the extra field types the engine uses.
create or replace function private.validate_creator_schema(p_schema jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare f jsonb;
begin
  if jsonb_typeof(p_schema) <> 'object' or jsonb_typeof(p_schema -> 'fields') <> 'array' then
    raise exception 'schema must be an object with a fields array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_schema -> 'fields') > 300 or pg_column_size(p_schema) > 256000 then
    raise exception 'form is too large' using errcode = '22023';
  end if;
  for f in select * from jsonb_array_elements(p_schema -> 'fields') loop
    if jsonb_typeof(f) <> 'object'
       or coalesce(f ->> 'type', '') not in ('section', 'text', 'textarea', 'number', 'date', 'time', 'passfail', 'yesno', 'picklist', 'checkbox',
                                            'weld_number', 'heat_number', 'photo', 'signature', 'hold_point', 'people')
       or length(coalesce(f ->> 'label', '')) not between 1 and 200
       or length(coalesce(f ->> 'id', '')) not between 1 and 64 then
      raise exception 'invalid field in form' using errcode = '22023';
    end if;
  end loop;
end $$;

-- Role limit on project team changes applies to signed-in people, not server-side work.
create or replace function private.project_member_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.org_id is distinct from (select org_id from public.projects where id = new.project_id) then
    raise exception 'member must belong to the project''s company' using errcode = '42501';
  end if;
  if auth.uid() is not null and private.role_rank(new.role) > private.role_rank(private.project_role(new.project_id)) then
    raise exception 'you cannot give a role above your own on this project' using errcode = '42501';
  end if;
  return new;
end $$;
