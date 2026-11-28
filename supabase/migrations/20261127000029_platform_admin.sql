-- Platform admin console (2026-11-27). Until now nothing could switch a module on:
-- org_modules is written only by the service role, billing is not built, and a
-- company's picks are a wish list. This gives Draco's own staff a way to switch
-- modules on and off for any company and to set its plan.
--
-- Who is staff is a table, not a role on a company: a platform admin is usually not
-- a member of the company they are switching modules on for. The table has no
-- policies and no grants, so it is reachable only through the functions below, and
-- every one of those checks private.is_platform_admin() itself. They are SECURITY
-- DEFINER, so that check is the only gate there is.

create table public.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  added_by    uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table public.platform_admins is 'Draco staff who may switch modules on for any company. No API access; see private.is_platform_admin().';
create index platform_admins_added_by on public.platform_admins (added_by) where added_by is not null;
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from public, anon, authenticated;

-- Staff, and signed in with MFA if they have it. An account that has enrolled a
-- second factor must have used it this session; a stolen password alone is not
-- enough to hand out modules. An account with no factor yet is let in, so the
-- first admin is not locked out of the console before they can enrol.
create function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
     and (private.session_aal() = 'aal2'
          or not exists (select 1 from auth.mfa_factors f
                          where f.user_id = auth.uid() and f.status = 'verified'))
$$;
revoke all on function private.is_platform_admin() from public, anon, authenticated;

-- For the app: 'no' (not staff), 'mfa' (staff, but this session has not passed MFA), 'yes'.
create function public.platform_admin_status() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not exists (select 1 from public.platform_admins a where a.user_id = auth.uid()) then 'no'
    when private.is_platform_admin() then 'yes'
    else 'mfa' end
$$;
revoke all on function public.platform_admin_status() from public, anon;
grant execute on function public.platform_admin_status() to authenticated;

-- Every company, with what it picked and what is switched on.
create function public.admin_list_orgs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', o.name, 'slug', o.slug, 'plan_type', o.plan_type, 'created_at', o.created_at,
      'members', (select count(*) from public.org_members m where m.org_id = o.id and m.status = 'active'),
      'owner_email', (select p.email from public.org_members m join public.profiles p on p.id = m.user_id
                       where m.org_id = o.id and m.role = 'owner' and m.status = 'active'
                       order by m.created_at limit 1),
      'industries', coalesce((select jsonb_agg(i.industry_key order by i.industry_key)
                                from public.org_industries i where i.org_id = o.id), '[]'::jsonb),
      'picks', coalesce((select jsonb_agg(k.module_key order by k.module_key)
                           from public.org_module_picks k where k.org_id = o.id), '[]'::jsonb),
      'modules', coalesce((select jsonb_agg(jsonb_build_object(
                             'key', om.module_key, 'source', om.source, 'active', om.active,
                             'starts_at', om.starts_at, 'ends_at', om.ends_at,
                             'billed', om.stripe_subscription_id is not null) order by om.module_key)
                             from public.org_modules om where om.org_id = o.id), '[]'::jsonb)
    ) order by o.name)
    from public.organizations o), '[]'::jsonb);
end $$;
revoke all on function public.admin_list_orgs() from public, anon;
grant execute on function public.admin_list_orgs() to authenticated;

-- Switch modules on or off for a company.
--   p_source   why it is on: 'comp' (complimentary), 'contract' or 'trial'. 'subscription'
--              belongs to billing and cannot be set by hand.
--   p_ends_at  when it switches itself off again; required for a trial.
-- Switching off keeps the row (active = false) so the history of what a company had
-- survives. A module billed through Stripe keeps its own source and end date when it
-- is switched back on: those belong to the subscription.
create function public.admin_set_org_modules(
  p_org uuid, p_modules text[], p_on boolean, p_source text default 'comp', p_ends_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_bad text; v_changed text[];
begin
  if not private.is_platform_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception 'company not found' using errcode = 'P0002';
  end if;
  p_modules := coalesce(p_modules, '{}');
  if cardinality(p_modules) = 0 then raise exception 'no modules given' using errcode = '22023'; end if;
  if cardinality(p_modules) > 100 then raise exception 'too many modules' using errcode = '22023'; end if;
  select string_agg(k, ', ') into v_bad from unnest(p_modules) k
   where not exists (select 1 from public.modules m where m.key = k and m.status <> 'retired');
  if v_bad is not null then raise exception 'unknown module: %', v_bad using errcode = '22023'; end if;

  if coalesce(p_on, false) then
    if p_source is null or p_source not in ('comp', 'contract', 'trial') then
      raise exception 'access type must be comp, contract or trial' using errcode = '22023';
    end if;
    if p_source = 'trial' and p_ends_at is null then
      raise exception 'a trial needs an end date' using errcode = '22023';
    end if;
    if p_ends_at is not null and p_ends_at <= now() then
      raise exception 'the end date must be in the future' using errcode = '22023';
    end if;
    with up as (
      insert into public.org_modules as om (org_id, module_key, source, active, starts_at, ends_at)
      select p_org, k, p_source, true, now(), p_ends_at from (select distinct unnest(p_modules) k) s
      on conflict (org_id, module_key) do update set
        active    = true,
        source    = case when om.stripe_subscription_id is not null then om.source else excluded.source end,
        ends_at   = case when om.stripe_subscription_id is not null then om.ends_at else excluded.ends_at end,
        starts_at = least(om.starts_at, now())
      returning om.module_key)
    select coalesce(array_agg(module_key order by module_key), '{}') into v_changed from up;
    perform private.audit(p_org, 'org.modules_on', 'organization', p_org::text,
      jsonb_strip_nulls(jsonb_build_object('modules', to_jsonb(v_changed), 'access', p_source,
        'until', to_char(p_ends_at at time zone 'UTC', 'YYYY-MM-DD'))));
  else
    with up as (
      update public.org_modules om set active = false
       where om.org_id = p_org and om.module_key = any (p_modules) and om.active
      returning om.module_key)
    select coalesce(array_agg(module_key order by module_key), '{}') into v_changed from up;
    if cardinality(v_changed) > 0 then
      perform private.audit(p_org, 'org.modules_off', 'organization', p_org::text,
        jsonb_build_object('modules', to_jsonb(v_changed)));
    end if;
  end if;
  return to_jsonb(v_changed);
end $$;
revoke all on function public.admin_set_org_modules(uuid, text[], boolean, text, timestamptz) from public, anon;
grant execute on function public.admin_set_org_modules(uuid, text[], boolean, text, timestamptz) to authenticated;

-- The plan shown on the company's page. It is a label; what a company can use is
-- decided by org_modules alone.
create function public.admin_set_org_plan(p_org uuid, p_plan public.plan_type) returns public.plan_type
language plpgsql security definer set search_path = '' as $$
declare v_before public.plan_type;
begin
  if not private.is_platform_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_plan is null then raise exception 'plan is required' using errcode = '22023'; end if;
  select o.plan_type into v_before from public.organizations o where o.id = p_org for update;
  if not found then raise exception 'company not found' using errcode = 'P0002'; end if;
  if v_before is distinct from p_plan then
    update public.organizations set plan_type = p_plan where id = p_org;
    perform private.audit(p_org, 'org.plan_set', 'organization', p_org::text,
      jsonb_build_object('from', v_before, 'to', p_plan));
  end if;
  return p_plan;
end $$;
revoke all on function public.admin_set_org_plan(uuid, public.plan_type) from public, anon;
grant execute on function public.admin_set_org_plan(uuid, public.plan_type) to authenticated;

-- The first platform admin: the account that owns Draco.
insert into public.platform_admins (user_id)
select u.id from auth.users u where lower(u.email) = 'jdhorton@outlook.com'
on conflict do nothing;
