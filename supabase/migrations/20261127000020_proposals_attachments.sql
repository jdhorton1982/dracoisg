-- Black Bull leftovers: proposals (drafted from an estimate) and files attached
-- to project log records (RFIs, submittals, changes, dailies, punch items...).

create table public.proposals (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  project_id    uuid not null references public.projects (id) on delete cascade,
  estimate_id   uuid references public.estimates (id) on delete set null,
  number        text not null check (char_length(btrim(number)) between 1 and 20),
  proposal_date date not null default current_date,
  validity_days integer not null default 60 check (validity_days between 1 and 365),
  status        text not null default 'Draft' check (status in ('Draft', 'Sent', 'Accepted', 'Declined', 'Superseded')),
  items         jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  total         numeric(14, 2) not null default 0,
  data          jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  document_id   uuid references public.documents (id) on delete set null,
  created_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (project_id, number)
);
create index proposals_org_idx on public.proposals (org_id, status);
alter table public.proposals enable row level security;
-- Proposals carry pricing: managers on the project (as with estimates).
create policy proposals_select on public.proposals for select to authenticated using (private.can_manage_project(project_id));
create policy proposals_insert on public.proposals for insert to authenticated
  with check (private.can_manage_project(project_id) and exists (select 1 from public.projects where id = project_id and org_id = proposals.org_id));
create policy proposals_update on public.proposals for update to authenticated
  using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id));
create policy proposals_delete on public.proposals for delete to authenticated using (private.can_manage_project(project_id));
create trigger proposals_touch before update on public.proposals for each row execute function private.touch_updated_at();
create trigger proposals_audit after insert or update or delete on public.proposals for each row execute function private.pm_audit();
grant select, insert, update, delete on public.proposals to authenticated;

create table public.pm_record_files (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  record_id   uuid not null references public.pm_records (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 255),
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (record_id, document_id)
);
create index pm_record_files_record on public.pm_record_files (record_id);
alter table public.pm_record_files enable row level security;
create policy pm_record_files_select on public.pm_record_files for select to authenticated using (private.can_read_project(project_id));
create policy pm_record_files_insert on public.pm_record_files for insert to authenticated
  with check (private.can_write_project(project_id)
    and created_by = auth.uid()
    and exists (select 1 from public.pm_records r where r.id = record_id and r.project_id = pm_record_files.project_id and r.org_id = pm_record_files.org_id)
    and exists (select 1 from public.documents d where d.id = document_id and d.org_id = pm_record_files.org_id));
create policy pm_record_files_delete on public.pm_record_files for delete to authenticated
  using (created_by = auth.uid() or private.can_manage_project(project_id));
create trigger pm_record_files_audit after insert or delete on public.pm_record_files for each row execute function private.pm_audit();
grant select, insert, delete on public.pm_record_files to authenticated;
