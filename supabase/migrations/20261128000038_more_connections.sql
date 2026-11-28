-- Xero, Sage Intacct, Oracle NetSuite and Gusto become direct connections
-- (2026-11-28). Each still needs its app registration and secrets on the
-- integrations function before a company can sign in to it.
update public.integration_providers set status = 'live', syncs = array['customers', 'invoices'],
  description = 'Send pay applications to Xero as draft invoices (with retainage). The contact is created if it is new; your bookkeeper approves the draft in Xero.'
 where key = 'xero';
update public.integration_providers set status = 'live', syncs = array['customers', 'invoices'],
  description = 'Send pay applications to Sage Intacct as draft AR invoices (with retainage), creating the customer if it is new. Needs your revenue GL account.'
 where key = 'sage_intacct';
update public.integration_providers set status = 'live', syncs = array['customers', 'invoices'],
  description = 'Send pay applications to NetSuite as invoices (with retainage), creating the customer if it is new. Needs the internal ID of your progress-billing item. NetSuite asks you to sign in again every 7 days.'
 where key = 'netsuite';
update public.integration_providers set status = 'live', syncs = array['employees', 'payroll_hours'],
  description = 'Match your crew list to Gusto employees, then send approved timesheet hours to Gusto as time sheets, regular and overtime, ready to sync into payroll.'
 where key = 'gusto';

-- The few values a connection needs from the company (a GL account, an item ID, a time zone).
create function public.set_integration_settings(p_org uuid, p_provider text, p_settings jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; clean jsonb := '{}'::jsonb;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'only an owner or admin can change a connection' using errcode = '42501';
  end if;
  if jsonb_typeof(p_settings) <> 'object' then raise exception 'settings must be an object' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_settings) loop
    if k not in ('income_account', 'location', 'item', 'subsidiary', 'time_zone') or jsonb_typeof(v) <> 'string'
       or (v #>> '{}') !~ '^[A-Za-z0-9 _./-]{0,60}$' then
      raise exception 'invalid setting %', k using errcode = '22023';
    end if;
    if (v #>> '{}') <> '' then clean := clean || jsonb_build_object(k, v #>> '{}'); end if;
  end loop;
  update public.integration_connections set settings = clean, updated_at = now() where org_id = p_org and provider_key = p_provider;
  if not found then raise exception 'connect the system first' using errcode = '22023'; end if;
  perform private.audit(p_org, 'integration.settings_changed', 'integration', p_provider, clean);
end $$;
revoke all on function public.set_integration_settings(uuid, text, jsonb) from public, anon;
grant execute on function public.set_integration_settings(uuid, text, jsonb) to authenticated;
