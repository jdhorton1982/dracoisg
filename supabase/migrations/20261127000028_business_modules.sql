-- The business half of Draco: job costing, subcontracts, purchasing and
-- receiving, scheduling, equipment and fleet, training records, and business
-- development (contacts and opportunities).
--
-- Access follows the rule already used for money and field records:
--   money (budgets, costs, subcontracts, sub invoices, opportunities)  -> project or company managers
--   field (schedule, receipts, equipment logs, training, contacts)     -> anyone who can write on the project / company
-- Every table gets the shared guard (created_by, project belongs to the company,
-- records cannot move between projects) and the audit trigger.

-- ------------------------------------------------------------------ job cost
create table public.job_budget_lines (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  code        text not null check (char_length(btrim(code)) between 1 and 30),
  description text not null default '' check (char_length(description) <= 200),
  category    text not null default 'labor' check (category in ('labor', 'material', 'equipment', 'subcontract', 'other')),
  budget      numeric(14, 2) not null default 0,
  budget_hours numeric(10, 1),
  sort        integer not null default 0,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, code, category)
);
create index job_budget_lines_project_idx on public.job_budget_lines (project_id, sort);

create table public.job_costs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  code        text not null check (char_length(btrim(code)) between 1 and 30),
  category    text not null default 'material' check (category in ('labor', 'material', 'equipment', 'subcontract', 'other')),
  cost_date   date not null default current_date,
  vendor      text check (char_length(vendor) <= 160),
  reference   text check (char_length(reference) <= 60),
  description text check (char_length(description) <= 300),
  quantity    numeric(12, 2),
  amount      numeric(14, 2) not null default 0,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index job_costs_project_idx on public.job_costs (project_id, code, cost_date);

-- ------------------------------------------------------------- subcontracts
create table public.subcontracts (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  project_id      uuid not null references public.projects (id) on delete cascade,
  company_id      uuid references public.companies (id) on delete set null,
  number          text not null check (char_length(btrim(number)) between 1 and 30),
  scope           text not null default '' check (char_length(scope) <= 400),
  code            text check (char_length(code) <= 30),
  status          text not null default 'Draft' check (status in ('Draft', 'Out for signature', 'Executed', 'Complete', 'Void')),
  original_amount numeric(14, 2) not null default 0,
  retainage_pct   numeric(5, 4) not null default 0.10 check (retainage_pct between 0 and 1),
  start_on        date,
  finish_on       date,
  executed_on     date,
  -- insurance: {gl, auto, wc, umbrella} expiry dates; changes: [{no, description, amount, status}]
  data            jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (project_id, number)
);
create index subcontracts_project_idx on public.subcontracts (project_id, status);

create table public.sub_invoices (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  project_id      uuid not null references public.projects (id) on delete cascade,
  subcontract_id  uuid not null references public.subcontracts (id) on delete cascade,
  number          integer not null check (number > 0),
  period_to       date,
  work_this_period numeric(14, 2) not null default 0,
  retainage_held  numeric(14, 2) not null default 0,
  status          text not null default 'Received' check (status in ('Received', 'Approved', 'Paid', 'Rejected')),
  waiver          text not null default 'None' check (waiver in ('None', 'Conditional', 'Unconditional', 'Final')),
  paid_on         date,
  notes           text check (char_length(notes) <= 1000),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (subcontract_id, number)
);
create index sub_invoices_project_idx on public.sub_invoices (project_id, status);

-- --------------------------------------------------------------- purchasing
create table public.purchase_orders (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  company_id  uuid references public.companies (id) on delete set null,
  number      text not null check (char_length(btrim(number)) between 1 and 30),
  vendor      text check (char_length(vendor) <= 160),
  code        text check (char_length(code) <= 30),
  status      text not null default 'Draft' check (status in ('Draft', 'Issued', 'Partly received', 'Received', 'Closed', 'Void')),
  issued_on   date,
  need_by     date,
  ship_to     text check (char_length(ship_to) <= 300),
  -- lines: [{item, description, qty, unit, unit_price}]
  lines       jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 200),
  tax         numeric(12, 2) not null default 0,
  freight     numeric(12, 2) not null default 0,
  notes       text check (char_length(notes) <= 2000),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, number)
);
create index purchase_orders_project_idx on public.purchase_orders (project_id, status);

create table public.material_receipts (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  po_id       uuid references public.purchase_orders (id) on delete set null,
  received_on date not null default current_date,
  packing_slip text check (char_length(packing_slip) <= 60),
  carrier     text check (char_length(carrier) <= 80),
  -- lines: [{line (index into the PO), item, description, qty, unit, condition, heat_no}]
  lines       jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 200),
  location    text check (char_length(location) <= 120),
  notes       text check (char_length(notes) <= 1000),
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index material_receipts_project_idx on public.material_receipts (project_id, received_on);

-- --------------------------------------------------------------- scheduling
create table public.schedule_activities (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  project_id    uuid not null references public.projects (id) on delete cascade,
  code          text not null check (char_length(btrim(code)) between 1 and 30),
  name          text not null check (char_length(btrim(name)) between 1 and 200),
  wbs           text check (char_length(wbs) <= 80),
  start_on      date not null,
  finish_on     date not null,
  baseline_start date,
  baseline_finish date,
  pct_complete  numeric(5, 2) not null default 0 check (pct_complete between 0 and 100),
  milestone     boolean not null default false,
  predecessors  text[] not null default '{}' check (cardinality(predecessors) <= 20),
  responsible   text check (char_length(responsible) <= 120),
  notes         text check (char_length(notes) <= 1000),
  sort          integer not null default 0,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (project_id, code),
  check (finish_on >= start_on)
);
create index schedule_activities_project_idx on public.schedule_activities (project_id, sort, start_on);

-- ---------------------------------------------------------- equipment fleet
create table public.equipment (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  unit_no       text not null check (char_length(btrim(unit_no)) between 1 and 30),
  description   text not null check (char_length(btrim(description)) between 1 and 160),
  category      text check (char_length(category) <= 60),
  make          text check (char_length(make) <= 60),
  model         text check (char_length(model) <= 60),
  year          integer check (year between 1950 and 2100),
  serial_no     text check (char_length(serial_no) <= 80),
  plate         text check (char_length(plate) <= 30),
  ownership     text not null default 'Owned' check (ownership in ('Owned', 'Leased', 'Rented')),
  status        text not null default 'Available' check (status in ('Available', 'On job', 'Down', 'In shop', 'Off rent', 'Sold')),
  project_id    uuid references public.projects (id) on delete set null,
  rate_hour     numeric(10, 2),
  rate_day      numeric(10, 2),
  meter         numeric(12, 1),
  service_every numeric(10, 1),
  last_service_meter numeric(12, 1),
  inspection_due date,
  registration_due date,
  data          jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (org_id, unit_no)
);

create table public.equipment_logs (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  equipment_id  uuid not null references public.equipment (id) on delete cascade,
  project_id    uuid references public.projects (id) on delete set null,
  log_date      date not null default current_date,
  kind          text not null check (kind in ('Usage', 'Inspection', 'Service', 'Repair', 'Fuel')),
  hours         numeric(8, 1) check (hours between 0 and 24),
  days          numeric(6, 2) check (days between 0 and 31),
  meter         numeric(12, 1),
  cost_code     text check (char_length(cost_code) <= 30),
  cost          numeric(12, 2),
  result        text check (result in ('Pass', 'Fail', 'Needs repair')),
  operator      text check (char_length(operator) <= 120),
  notes         text check (char_length(notes) <= 1000),
  data          jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index equipment_logs_equipment_idx on public.equipment_logs (equipment_id, log_date desc);
create index equipment_logs_project_idx on public.equipment_logs (project_id, log_date) where project_id is not null;

-- ----------------------------------------------------------------- training
create table public.training_records (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  employee_id   uuid not null references public.employees (id) on delete cascade,
  course        text not null check (char_length(btrim(course)) between 1 and 160),
  kind          text not null default 'Certification' check (kind in ('Certification', 'Training', 'Qualification', 'License', 'Medical')),
  provider      text check (char_length(provider) <= 160),
  cert_no       text check (char_length(cert_no) <= 80),
  completed_on  date,
  expires_on    date,
  document_id   uuid references public.documents (id) on delete set null,
  notes         text check (char_length(notes) <= 1000),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index training_records_employee_idx on public.training_records (employee_id, expires_on);
create index training_records_org_expiry_idx on public.training_records (org_id, expires_on);

-- ---------------------------------------------------- business development
create table public.contacts (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  company_id  uuid references public.companies (id) on delete set null,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  title       text check (char_length(title) <= 120),
  email       text check (char_length(email) <= 200),
  phone       text check (char_length(phone) <= 40),
  notes       text check (char_length(notes) <= 2000),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index contacts_org_idx on public.contacts (org_id, name);

create table public.opportunities (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 200),
  company_id    uuid references public.companies (id) on delete set null,
  contact_id    uuid references public.contacts (id) on delete set null,
  stage         text not null default 'Lead' check (stage in ('Lead', 'Qualified', 'Bidding', 'Submitted', 'Won', 'Lost', 'No bid')),
  value         numeric(14, 2),
  probability   integer check (probability between 0 and 100),
  bid_due       date,
  expected_award date,
  market        text check (char_length(market) <= 60),
  location      text check (char_length(location) <= 160),
  source        text check (char_length(source) <= 80),
  owner_name    text check (char_length(owner_name) <= 120),
  next_step     text check (char_length(next_step) <= 300),
  next_step_on  date,
  project_id    uuid references public.projects (id) on delete set null,
  estimate_id   uuid references public.estimates (id) on delete set null,
  lost_reason   text check (char_length(lost_reason) <= 300),
  notes         text check (char_length(notes) <= 4000),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index opportunities_org_idx on public.opportunities (org_id, stage, bid_due);

-- Sub invoices take their project and company from the subcontract.
create function private.sub_invoice_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  select org_id, project_id into v from public.subcontracts where id = new.subcontract_id;
  if v is null then raise exception 'subcontract not found' using errcode = '23503'; end if;
  new.org_id := v.org_id; new.project_id := v.project_id;
  return new;
end $$;
create trigger sub_invoices_fill before insert or update on public.sub_invoices for each row execute function private.sub_invoice_fill();

-- Equipment logs take their company from the unit; a log's project must be the company's.
create function private.equipment_log_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select org_id into new.org_id from public.equipment where id = new.equipment_id;
  if new.org_id is null then raise exception 'equipment not found' using errcode = '23503'; end if;
  return new;
end $$;
create trigger equipment_logs_fill before insert or update on public.equipment_logs for each row execute function private.equipment_log_fill();

-- Training records take their company from the employee.
create function private.training_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select org_id into new.org_id from public.employees where id = new.employee_id;
  if new.org_id is null then raise exception 'employee not found' using errcode = '23503'; end if;
  return new;
end $$;
create trigger training_records_fill before insert or update on public.training_records for each row execute function private.training_fill();

-- Company links must stay inside the company.
create function private.same_org_links() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_new jsonb := to_jsonb(new); k text; v_org uuid;
begin
  foreach k in array array['company_id:companies', 'contact_id:contacts', 'estimate_id:estimates', 'document_id:documents', 'po_id:purchase_orders'] loop
    if v_new ? split_part(k, ':', 1) and (v_new->>split_part(k, ':', 1)) is not null then
      execute format('select org_id from public.%I where id = $1', split_part(k, ':', 2)) into v_org using (v_new->>split_part(k, ':', 1))::uuid;
      if v_org is distinct from new.org_id then raise exception '% belongs to another company', split_part(k, ':', 1) using errcode = '42501'; end if;
    end if;
  end loop;
  if v_new ? 'project_id' and (v_new->>'project_id') is not null and tg_table_name in ('equipment', 'equipment_logs', 'opportunities') then
    select org_id into v_org from public.projects where id = (v_new->>'project_id')::uuid;
    if v_org is distinct from new.org_id then raise exception 'project belongs to another company' using errcode = '42501'; end if;
  end if;
  return new;
end $$;

-- Company records whose project can change (a unit moves to another job; a won
-- opportunity gets its project): stamp who and when, keep the company fixed.
create function private.biz_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now();
  else
    if new.org_id is distinct from old.org_id then raise exception 'records cannot move to another company' using errcode = '42501'; end if;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['job_budget_lines', 'job_costs', 'subcontracts', 'sub_invoices', 'purchase_orders', 'material_receipts',
                           'schedule_activities', 'equipment', 'equipment_logs', 'training_records', 'contacts', 'opportunities'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.%s()', t || '_guard', t,
      case when t in ('equipment', 'equipment_logs', 'training_records', 'contacts', 'opportunities') then 'biz_touch' else 'pm_guard' end);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.same_org_links()', t || '_links', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.pm_audit()', t || '_audit', t);
  end loop;

  -- Money on a project: its managers.
  foreach t in array array['job_budget_lines', 'job_costs', 'subcontracts', 'sub_invoices'] loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_manage_project(project_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_manage_project(project_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_project(project_id))', t || '_delete', t);
  end loop;
  -- Purchase orders: the crew sees them to receive against; managers write them.
  execute 'create policy purchase_orders_select on public.purchase_orders for select to authenticated using (private.can_read_project(project_id))';
  execute 'create policy purchase_orders_insert on public.purchase_orders for insert to authenticated with check (private.can_manage_project(project_id))';
  execute 'create policy purchase_orders_update on public.purchase_orders for update to authenticated using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id))';
  execute 'create policy purchase_orders_delete on public.purchase_orders for delete to authenticated using (private.can_manage_project(project_id))';
  -- Field records on a project.
  foreach t in array array['material_receipts', 'schedule_activities'] loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_read_project(project_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_write_project(project_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_write_project(project_id)) with check (private.can_write_project(project_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_project(project_id))', t || '_delete', t);
  end loop;
  -- Company records: read by the company, written by inspectors and up.
  foreach t in array array['equipment', 'equipment_logs', 'training_records', 'contacts'] loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_access_org(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_write_org(org_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_write_org(org_id)) with check (private.can_write_org(org_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_manage_org(org_id))', t || '_delete', t);
  end loop;
  -- The sales pipeline: managers.
  execute 'create policy opportunities_select on public.opportunities for select to authenticated using (private.can_manage_org(org_id))';
  execute 'create policy opportunities_insert on public.opportunities for insert to authenticated with check (private.can_manage_org(org_id))';
  execute 'create policy opportunities_update on public.opportunities for update to authenticated using (private.can_manage_org(org_id)) with check (private.can_manage_org(org_id))';
  execute 'create policy opportunities_delete on public.opportunities for delete to authenticated using (private.can_manage_org(org_id))';
end $$;

revoke all on function private.sub_invoice_fill(), private.equipment_log_fill(), private.training_fill(), private.same_org_links(), private.biz_touch() from public, anon, authenticated;

-- The business modules are built now.
update public.modules set status = 'live'
 where key in ('crm', 'estimating', 'contracts', 'project_management', 'job_cost', 'scheduling', 'document_control',
               'submittals', 'workforce', 'safety', 'equipment', 'field_ops', 'materials');
