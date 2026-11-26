-- =====================================================================
-- Creator — shared builder for forms, checklists and report templates.
-- Built once in Draco Core; every app's Creator tab reads and writes here,
-- so a form built once can be used in several apps (module_keys).
-- Editing changes the working copy; Publish freezes a numbered version.
-- Records filled in the field keep the version they were filled on.
-- =====================================================================

create table public.creator_templates (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  kind             text not null check (kind in ('form', 'checklist', 'report')),
  name             text not null check (length(btrim(name)) between 2 and 120),
  description      text check (description is null or length(description) <= 1000),
  module_keys      text[] not null default '{}',
  schema           jsonb not null default '{"fields": []}'::jsonb,
  status           text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  current_version  int not null default 0,
  has_unpublished  boolean not null default true,
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index creator_templates_org_idx on public.creator_templates (org_id, kind);
create index creator_templates_modules_idx on public.creator_templates using gin (module_keys);

create table public.creator_template_versions (
  template_id   uuid not null references public.creator_templates (id) on delete cascade,
  version       int not null,
  schema        jsonb not null,
  published_by  uuid references auth.users (id) on delete set null,
  published_at  timestamptz not null default now(),
  primary key (template_id, version)
);

create trigger creator_templates_touch before update on public.creator_templates
  for each row execute function private.touch_updated_at();

alter table public.creator_templates enable row level security;
alter table public.creator_template_versions enable row level security;
revoke insert, update, delete on public.creator_templates, public.creator_template_versions from anon, authenticated;
revoke all on public.creator_templates, public.creator_template_versions from anon;

create policy creator_templates_select on public.creator_templates for select to authenticated
  using (private.can_access_org(org_id));
create policy creator_template_versions_select on public.creator_template_versions for select to authenticated
  using (exists (select 1 from public.creator_templates t
                 where t.id = template_id and private.can_access_org(t.org_id)));

-- Validates the field list the builder sends.
create function private.validate_creator_schema(p_schema jsonb) returns void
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
       or coalesce(f ->> 'type', '') not in ('section', 'text', 'number', 'date', 'passfail', 'picklist',
                                            'weld_number', 'heat_number', 'photo', 'signature', 'hold_point')
       or length(coalesce(f ->> 'label', '')) not between 1 and 200
       or length(coalesce(f ->> 'id', '')) not between 1 and 64 then
      raise exception 'invalid field in form' using errcode = '22023';
    end if;
  end loop;
end $$;

create function public.save_creator_template(
  p_org uuid, p_id uuid, p_kind text, p_name text, p_description text,
  p_module_keys text[], p_schema jsonb
) returns public.creator_templates
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.creator_templates;
  v_keys text[] := coalesce(p_module_keys, '{}');
begin
  if not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform private.validate_creator_schema(p_schema);
  if exists (select 1 from unnest(v_keys) k where k not in (select key from public.modules)) then
    raise exception 'unknown app in Use in' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.creator_templates (org_id, kind, name, description, module_keys, schema, created_by, updated_by)
    values (p_org, p_kind, btrim(p_name), nullif(btrim(p_description), ''), v_keys, p_schema, auth.uid(), auth.uid())
    returning * into v_row;
    perform private.audit(p_org, 'creator.created', 'creator_template', v_row.id::text,
                          jsonb_build_object('name', v_row.name, 'kind', v_row.kind));
  else
    update public.creator_templates set
      name = btrim(p_name), description = nullif(btrim(p_description), ''),
      module_keys = v_keys, schema = p_schema, has_unpublished = true, updated_by = auth.uid()
    where id = p_id and org_id = p_org and status <> 'archived'
    returning * into v_row;
    if v_row.id is null then raise exception 'template not found' using errcode = 'P0002'; end if;
  end if;
  return v_row;
end $$;

create function public.publish_creator_template(p_id uuid) returns public.creator_templates
language plpgsql security definer set search_path = '' as $$
declare v_row public.creator_templates;
begin
  select * into v_row from public.creator_templates where id = p_id for update;
  if v_row.id is null
     or not private.has_org_role(v_row.org_id, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.status = 'archived' then raise exception 'template is archived' using errcode = 'P0001'; end if;
  if jsonb_array_length(v_row.schema -> 'fields') = 0 then
    raise exception 'add at least one field before publishing' using errcode = 'P0001';
  end if;

  insert into public.creator_template_versions (template_id, version, schema, published_by)
  values (v_row.id, v_row.current_version + 1, v_row.schema, auth.uid());

  update public.creator_templates
     set current_version = current_version + 1, status = 'published', has_unpublished = false, updated_by = auth.uid()
   where id = p_id
  returning * into v_row;

  perform private.audit(v_row.org_id, 'creator.published', 'creator_template', v_row.id::text,
                        jsonb_build_object('name', v_row.name, 'version', v_row.current_version,
                                           'apps', v_row.module_keys));
  return v_row;
end $$;

revoke execute on function public.save_creator_template(uuid, uuid, text, text, text, text[], jsonb),
  public.publish_creator_template(uuid) from public, anon;
grant execute on function public.save_creator_template(uuid, uuid, text, text, text, text[], jsonb),
  public.publish_creator_template(uuid) to authenticated;
