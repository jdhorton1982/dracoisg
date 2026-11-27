-- Project management (company-wide modules), moved over from the Black Bull
-- management system. Its localStorage DB lists become org-scoped tables:
--   projects (extended)  ← DB.projects (pipeline phase, contract, bid info)
--   companies            ← DB.directory
--   project_members      ← users.projects (who is assigned to which job)
--   pm_records           ← submittals, rfis, changes, transmittals, dailies,
--                          deficiencies, closeout (one table, kind column)
--   bid_packages         ← DB.bidpackages
--   estimates            ← DB.estimates
--   sov_lines, pay_apps  ← DB.sov, DB.payapps
--   employees, employee_rates, timesheets, cert_payrolls
--
-- Roles (Black Bull → Draco): Administrator → owner/admin, Project Manager →
-- manager, Project Staff → inspector, Read Only → auditor/viewer.
-- Money (estimates, SOV, pay apps, wage rates, certified payroll) is manager
-- and up, as in Black Bull's can('money').
--
-- Writes go straight to the tables under RLS. A guard trigger stamps the
-- author, blocks moving a row to another company or project, and checks the
-- project belongs to the row's company; an audit trigger logs every change.

-- ---------------------------------------------------------------- helpers
create function private.can_manage_org(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[])
$$;

create function private.is_member_of(p_org uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_access_org(p_org) and exists (select 1 from public.org_members m
     where m.org_id = p_org and m.user_id = p_user and m.status = 'active')
$$;

-- --------------------------------------------------------------- projects
alter table public.projects
  add column phase text not null default 'Active'
    check (phase in ('Lead', 'Bidding', 'Awarded', 'Active', 'Closeout', 'Complete', 'Lost', 'No Bid')),
  add column project_type text check (char_length(project_type) <= 40),
  add column contract_amount numeric(14, 2) check (contract_amount >= 0),
  add column retainage_pct numeric(5, 4) default 0.10 check (retainage_pct between 0 and 1),
  add column duration_days integer check (duration_days between 0 and 10000),
  add column ntp_on date,
  add column substantial_on date,
  add column details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object');

create function public.update_project_pm(p_project uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.can_manage_org(v_org) then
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

-- ----------------------------------------------------------------- tables
create table public.companies (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  company    text not null check (char_length(btrim(company)) between 1 and 160),
  type       text not null default 'Subcontractor' check (char_length(type) <= 40),
  contact    text check (char_length(contact) <= 120),
  phone      text check (char_length(phone) <= 40),
  email      text check (char_length(email) <= 200),
  trades     text check (char_length(trades) <= 400),
  data       jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index companies_org_idx on public.companies (org_id, company);

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  org_id     uuid not null references public.organizations (id) on delete cascade,
  role_note  text check (char_length(role_note) <= 60),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members (user_id);

create table public.pm_records (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  project_id    uuid not null references public.projects (id) on delete cascade,
  kind          text not null check (kind in
                  ('submittal', 'rfi', 'change', 'transmittal', 'daily', 'deficiency', 'closeout')),
  number        text not null default '' check (char_length(number) <= 40),
  rev           text not null default '0' check (char_length(rev) <= 10),
  title         text check (char_length(title) <= 300),
  status        text not null default 'Open' check (char_length(status) <= 40),
  record_date   date,
  due_on        date,
  amount        numeric(14, 2),
  days          integer check (days between -10000 and 10000),
  ball_in_court text check (char_length(ball_in_court) <= 80),
  company_id    uuid references public.companies (id) on delete set null,
  parent_id     uuid references public.pm_records (id) on delete set null,
  document_id   uuid references public.documents (id) on delete set null,
  data          jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (project_id, kind, number, rev)
);
create index pm_records_project_idx on public.pm_records (project_id, kind, status);
create index pm_records_org_idx on public.pm_records (org_id, kind, due_on);

create table public.bid_packages (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  project_id uuid not null unique references public.projects (id) on delete cascade,
  market     text check (char_length(market) <= 40),
  items      jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  data       jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.estimates (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  name       text not null check (char_length(btrim(name)) between 1 and 160),
  rev        text not null default '0' check (char_length(rev) <= 10),
  status     text not null default 'Draft' check (status in ('Draft', 'In Review', 'Submitted', 'Won', 'Lost', 'Void')),
  base_bid   numeric(14, 2),
  model      jsonb not null default '{}'::jsonb check (jsonb_typeof(model) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index estimates_org_idx on public.estimates (org_id, project_id);

create table public.sov_lines (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  item        text not null check (char_length(item) <= 20),
  description text not null check (char_length(description) <= 300),
  scheduled   numeric(14, 2) not null default 0,
  retainage   boolean not null default true,
  sort        integer not null default 0,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, item)
);

create table public.pay_apps (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  project_id     uuid not null references public.projects (id) on delete cascade,
  number         integer not null check (number > 0),
  period_from    date,
  period_to      date,
  status         text not null default 'Draft' check (status in ('Draft', 'Submitted', 'Approved', 'Paid')),
  retainage_pct  numeric(5, 4) not null default 0.10 check (retainage_pct between 0 and 1),
  prev_payments  numeric(14, 2) not null default 0,
  lines          jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  document_id    uuid references public.documents (id) on delete set null,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (project_id, number)
);

create table public.employees (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  employee_no    text check (char_length(employee_no) <= 30),
  name           text not null check (char_length(btrim(name)) between 1 and 120),
  craft          text check (char_length(craft) <= 80),
  classification text check (char_length(classification) <= 80),
  phone          text check (char_length(phone) <= 40),
  certs          text check (char_length(certs) <= 400),
  active         boolean not null default true,
  user_id        uuid references auth.users (id) on delete set null,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, employee_no)
);

-- Wage rates kept apart so field staff can pick crew without seeing pay.
create table public.employee_rates (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  org_id      uuid not null references public.organizations (id) on delete cascade,
  rate        numeric(8, 2) not null default 0 check (rate >= 0),
  fringe      numeric(8, 2) not null default 0 check (fringe >= 0),
  ot_mult     numeric(4, 2) not null default 1.5 check (ot_mult between 1 and 3),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.timesheets (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  week_ending date not null,
  foreman     text check (char_length(foreman) <= 120),
  status      text not null default 'Draft' check (status in ('Draft', 'Submitted', 'Approved')),
  rows        jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index timesheets_project_idx on public.timesheets (project_id, week_ending);

create table public.cert_payrolls (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  project_id   uuid not null references public.projects (id) on delete cascade,
  timesheet_id uuid references public.timesheets (id) on delete set null,
  number       integer not null check (number > 0),
  week_ending  date not null,
  status       text not null default 'Draft' check (status in ('Draft', 'Ready', 'Submitted')),
  data         jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  document_id  uuid references public.documents (id) on delete set null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (project_id, number)
);

-- --------------------------------------------------------------- triggers
create function private.pm_guard() returns trigger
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

  -- Status steps that need a manager.
  if tg_table_name = 'pm_records' and v_new->>'kind' = 'change'
     and v_new->>'status' in ('Approved', 'Executed')
     and (tg_op = 'INSERT' or v_old->>'status' is distinct from v_new->>'status')
     and not private.can_manage_org(new.org_id) then
    raise exception 'a manager must approve or execute a change' using errcode = '42501';
  end if;
  if tg_table_name = 'timesheets' then
    if v_new->>'status' = 'Approved'
       and (tg_op = 'INSERT' or v_old->>'status' is distinct from 'Approved') then
      if not private.can_manage_org(new.org_id) then
        raise exception 'a manager must approve timesheets' using errcode = '42501';
      end if;
      new.approved_by := auth.uid();
      new.approved_at := now();
    elsif tg_op = 'UPDATE' and v_old->>'status' = 'Approved' and not private.can_manage_org(new.org_id) then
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

create function private.pm_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_target text := coalesce(v_row->>'id', v_row->>'employee_id',
                            (v_row->>'project_id') || ':' || (v_row->>'user_id'));
begin
  perform private.audit((v_row->>'org_id')::uuid,
    tg_table_name || '.' || lower(tg_op), tg_table_name, v_target,
    jsonb_strip_nulls(jsonb_build_object('kind', v_row->>'kind', 'number', v_row->>'number',
      'status', v_row->>'status', 'project', v_row->>'project_id')));
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies', 'project_members', 'pm_records', 'bid_packages', 'estimates',
                           'sov_lines', 'pay_apps', 'employees', 'employee_rates', 'timesheets', 'cert_payrolls']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I before insert or update on public.%I
                      for each row execute function private.pm_guard()', t || '_guard', t);
    execute format('create trigger %I after insert or update or delete on public.%I
                      for each row execute function private.pm_audit()', t || '_audit', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- --------------------------------------------------------------- policies
-- Field records: read by the company, written by inspectors and up, deleted by managers.
do $$
declare t text;
begin
  foreach t in array array['companies', 'pm_records', 'bid_packages', 'employees', 'timesheets']
  loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_access_org(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_write_org(org_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_write_org(org_id)) with check (private.can_write_org(org_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_org(org_id))', t || '_delete', t);
  end loop;
  -- Money and assignments: managers and up only.
  foreach t in array array['estimates', 'sov_lines', 'pay_apps', 'employee_rates', 'cert_payrolls']
  loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_manage_org(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_manage_org(org_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_manage_org(org_id)) with check (private.can_manage_org(org_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_org(org_id))', t || '_delete', t);
  end loop;
end $$;

create policy project_members_select on public.project_members for select to authenticated
  using (private.can_access_org(org_id));
create policy project_members_insert on public.project_members for insert to authenticated
  with check (private.can_manage_org(org_id) and private.is_member_of(org_id, user_id));
create policy project_members_update on public.project_members for update to authenticated
  using (private.can_manage_org(org_id)) with check (private.can_manage_org(org_id));
create policy project_members_delete on public.project_members for delete to authenticated
  using (private.can_manage_org(org_id));

-- ------------------------------------------------------------ permissions
-- RLS policies call these as the signed-in user.
revoke all on function private.can_manage_org(uuid), private.is_member_of(uuid, uuid) from public, anon;
grant execute on function private.can_manage_org(uuid), private.can_write_org(uuid),
  private.is_member_of(uuid, uuid) to authenticated;
revoke all on function private.pm_guard() from public, anon, authenticated;
revoke all on function private.pm_audit() from public, anon, authenticated;
revoke all on function public.update_project_pm(uuid, jsonb) from public, anon;
grant execute on function public.update_project_pm(uuid, jsonb) to authenticated;
