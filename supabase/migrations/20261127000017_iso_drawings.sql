-- Piping Drawings module: drawings made with the IsoSketch program inside Draco.
-- One row per drawing; doc is the same JSON a .hpiso file holds.
create table public.iso_drawings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 200),
  line_number text,
  doc jsonb not null,
  document_id uuid references public.documents(id) on delete set null,
  issued_revision text,
  issued_at timestamptz,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index iso_drawings_org on public.iso_drawings (org_id, updated_at desc);
create index iso_drawings_project on public.iso_drawings (project_id) where project_id is not null;
alter table public.iso_drawings enable row level security;

create function private.iso_read(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, 'piping_drawings')
     and case when p_project is null then private.can_access_org(p_org) else private.can_read_project(p_project) end
$$;
create function private.iso_write(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.org_has_module(p_org, 'piping_drawings')
     and case when p_project is null then private.can_write_org(p_org) else private.can_write_project(p_project) end
     and (p_project is null or exists (select 1 from public.projects where id = p_project and org_id = p_org))
$$;

create policy "iso drawings readable" on public.iso_drawings for select to authenticated using (private.iso_read(org_id, project_id));
create policy "iso drawings insert" on public.iso_drawings for insert to authenticated with check (private.iso_write(org_id, project_id));
create policy "iso drawings update" on public.iso_drawings for update to authenticated
  using (private.iso_write(org_id, project_id)) with check (private.iso_write(org_id, project_id));
create policy "iso drawings delete" on public.iso_drawings for delete to authenticated
  using (public.org_has_module(org_id, 'piping_drawings') and (created_by = auth.uid() or
    case when project_id is null then private.can_manage_org(org_id) else private.can_manage_project(project_id) end));

create function private.iso_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id; new.created_by := old.created_by; new.created_at := old.created_at;
  else
    new.created_by := auth.uid(); new.created_at := now();
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
create trigger iso_drawings_guard before insert or update on public.iso_drawings for each row execute function private.iso_guard();
create trigger iso_drawings_audit after insert or update or delete on public.iso_drawings for each row execute function private.pm_audit();

grant select, insert, update, delete on public.iso_drawings to authenticated;
