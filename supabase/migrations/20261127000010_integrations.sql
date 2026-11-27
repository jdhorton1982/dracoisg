-- Connections to outside accounting and payroll systems (QuickBooks Online,
-- ADP, Sage Intacct, NetSuite, Xero, Viewpoint Vista, Foundation ...), and the
-- Draco MCP connector's audit trail.
--
-- A company connects a system once (owner/admin). The provider's OAuth tokens
-- live in private.integration_secrets, which no signed-in user can read; only
-- the integrations edge function (service role) touches them. Everyone in the
-- company can see that a connection exists, its status and the sync history.

create table public.integration_providers (
  key          text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name         text not null,
  category     text not null check (category in ('accounting', 'payroll', 'construction_erp', 'project')),
  auth         text not null check (auth in ('oauth2', 'file', 'api_key')),
  status       text not null default 'planned' check (status in ('live', 'file_only', 'planned')),
  syncs        text[] not null default '{}',
  description  text not null default '',
  sort_order   integer not null default 100
);

insert into public.integration_providers (key, name, category, auth, status, syncs, description, sort_order) values
 ('quickbooks_online', 'QuickBooks Online', 'accounting', 'oauth2', 'live',
   array['customers', 'projects', 'invoices'],
   'Send pay applications as invoices (with retainage), creating the customer and job in QuickBooks. Timesheet hours and vendors next.', 10),
 ('adp_wfn', 'ADP Workforce Now', 'payroll', 'file', 'file_only',
   array['payroll_hours'],
   'Approved timesheet hours as an ADP pay data import file. Direct connection after ADP Marketplace approval.', 20),
 ('adp_run', 'RUN Powered by ADP', 'payroll', 'file', 'file_only',
   array['payroll_hours'],
   'Approved timesheet hours as a RUN import file for small-business payroll.', 21),
 ('quickbooks_desktop', 'QuickBooks Desktop / Enterprise', 'accounting', 'file', 'file_only',
   array['invoices', 'time_activities'],
   'Pay applications and hours as IIF files to import into QuickBooks Desktop or Enterprise.', 30),
 ('sage_intacct', 'Sage Intacct', 'accounting', 'oauth2', 'planned',
   array['projects', 'invoices', 'job_cost'],
   'Projects, AR invoices and job cost for Sage Intacct Construction.', 40),
 ('sage_300cre', 'Sage 300 CRE (Timberline)', 'construction_erp', 'file', 'file_only',
   array['payroll_hours', 'job_cost'],
   'Timecard and job cost import files for Sage 300 Construction and Real Estate.', 45),
 ('netsuite', 'Oracle NetSuite', 'accounting', 'oauth2', 'planned',
   array['projects', 'invoices', 'time_activities'], 'Projects, invoices and time for NetSuite.', 50),
 ('xero', 'Xero', 'accounting', 'oauth2', 'planned',
   array['invoices', 'customers'], 'Invoices and contacts for Xero.', 55),
 ('viewpoint_vista', 'Viewpoint Vista (Trimble)', 'construction_erp', 'file', 'file_only',
   array['payroll_hours', 'job_cost', 'invoices'],
   'Timecard, AR and job cost import files for Viewpoint Vista.', 60),
 ('foundation', 'Foundation Software', 'construction_erp', 'file', 'file_only',
   array['payroll_hours', 'job_cost'], 'Payroll time and job cost import files for Foundation.', 65),
 ('paychex', 'Paychex Flex', 'payroll', 'file', 'file_only',
   array['payroll_hours'], 'Approved hours as a Paychex Flex import file.', 70),
 ('gusto', 'Gusto', 'payroll', 'oauth2', 'planned',
   array['payroll_hours', 'employees'], 'Employees and hours for Gusto payroll.', 75);

create table public.integration_connections (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  provider_key  text not null references public.integration_providers (key),
  status        text not null default 'pending' check (status in ('pending', 'connected', 'error', 'disconnected')),
  external_name text check (char_length(external_name) <= 200),   -- e.g. the QuickBooks company name
  external_id   text check (char_length(external_id) <= 100),     -- e.g. QuickBooks realmId
  settings      jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  last_error    text,
  connected_by  uuid references auth.users (id) on delete set null,
  connected_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (org_id, provider_key)
);

-- Draco record ↔ outside record, so a re-sync updates instead of duplicating.
create table public.integration_links (
  connection_id uuid not null references public.integration_connections (id) on delete cascade,
  org_id        uuid not null references public.organizations (id) on delete cascade,
  draco_table   text not null,
  draco_id      uuid not null,
  external_type text not null,
  external_id   text not null,
  synced_at     timestamptz not null default now(),
  primary key (connection_id, draco_table, draco_id)
);

create table public.integration_sync_log (
  id            bigint generated always as identity primary key,
  connection_id uuid references public.integration_connections (id) on delete set null,
  org_id        uuid not null references public.organizations (id) on delete cascade,
  provider_key  text not null,
  action        text not null,
  ok            boolean not null,
  detail        jsonb not null default '{}'::jsonb,
  actor_id      uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index integration_sync_log_org_idx on public.integration_sync_log (org_id, created_at desc);

-- Provider tokens: never readable through the API.
create table private.integration_secrets (
  connection_id uuid primary key references public.integration_connections (id) on delete cascade,
  access_token  text,
  refresh_token text,
  expires_at    timestamptz,
  refresh_expires_at timestamptz,
  updated_at    timestamptz not null default now()
);
-- One-time OAuth state values (CSRF protection for the connect flow).
create table private.integration_oauth_states (
  state        text primary key,
  org_id       uuid not null references public.organizations (id) on delete cascade,
  provider_key text not null,
  user_id      uuid not null references auth.users (id) on delete cascade,
  return_to    text,
  created_at   timestamptz not null default now()
);
revoke all on private.integration_secrets, private.integration_oauth_states from public, anon, authenticated;

alter table public.integration_providers enable row level security;
alter table public.integration_connections enable row level security;
alter table public.integration_links enable row level security;
alter table public.integration_sync_log enable row level security;
create policy integration_providers_select on public.integration_providers for select to authenticated using (true);
create policy integration_connections_select on public.integration_connections for select to authenticated using (private.can_access_org(org_id));
create policy integration_links_select on public.integration_links for select to authenticated using (private.can_access_org(org_id));
create policy integration_sync_log_select on public.integration_sync_log for select to authenticated using (private.can_access_org(org_id));
revoke all on public.integration_providers, public.integration_connections, public.integration_links, public.integration_sync_log from anon, authenticated;
grant select on public.integration_providers, public.integration_connections, public.integration_links, public.integration_sync_log to authenticated;

-- Start a connection: owner/admin only. Returns a one-time state for the OAuth redirect.
create function public.begin_integration(p_org uuid, p_provider text, p_return_to text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_state text; v_auth text;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'only an owner or admin can connect outside systems' using errcode = '42501';
  end if;
  select auth into v_auth from public.integration_providers where key = p_provider and status = 'live';
  if v_auth is distinct from 'oauth2' then
    raise exception 'this system cannot be connected directly yet' using errcode = '22023';
  end if;
  v_state := encode(extensions.gen_random_bytes(24), 'hex');
  delete from private.integration_oauth_states where created_at < now() - interval '30 minutes';
  insert into private.integration_oauth_states (state, org_id, provider_key, user_id, return_to)
  values (v_state, p_org, p_provider, auth.uid(), left(p_return_to, 300));
  insert into public.integration_connections (org_id, provider_key, status)
  values (p_org, p_provider, 'pending')
  on conflict (org_id, provider_key) do update set status = case
    when public.integration_connections.status = 'connected' then 'connected' else 'pending' end, updated_at = now();
  perform private.audit(p_org, 'integration.connect_started', 'integration', p_provider, '{}'::jsonb);
  return v_state;
end $$;

create function public.disconnect_integration(p_org uuid, p_provider text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'only an owner or admin can disconnect outside systems' using errcode = '42501';
  end if;
  select id into v_id from public.integration_connections where org_id = p_org and provider_key = p_provider;
  if v_id is null then return; end if;
  delete from private.integration_secrets where connection_id = v_id;
  update public.integration_connections set status = 'disconnected', updated_at = now() where id = v_id;
  perform private.audit(p_org, 'integration.disconnected', 'integration', p_provider, '{}'::jsonb);
end $$;

-- Record a file export (ADP, IIF, CSV) in the sync log; any writer in the company.
create function public.log_integration_export(p_org uuid, p_provider text, p_action text, p_detail jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.integration_sync_log (org_id, provider_key, action, ok, detail, actor_id)
  values (p_org, p_provider, left(p_action, 60), true, coalesce(p_detail, '{}'::jsonb), auth.uid());
  perform private.audit(p_org, 'integration.export', 'integration', p_provider, jsonb_build_object('action', p_action));
end $$;

revoke all on function public.begin_integration(uuid, text, text), public.disconnect_integration(uuid, text),
  public.log_integration_export(uuid, text, text, jsonb) from public, anon;
grant execute on function public.begin_integration(uuid, text, text), public.disconnect_integration(uuid, text),
  public.log_integration_export(uuid, text, text, jsonb) to authenticated;
