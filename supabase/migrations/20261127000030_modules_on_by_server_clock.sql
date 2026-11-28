-- Whether a module is on is decided by the server's clock, never the browser's
-- (2026-11-27). The app compared starts_at with the computer's own time, so on a
-- computer running a few seconds behind, a module switched on a moment ago still
-- read as "not started": the admin console went on showing "Switch on" and the
-- side menu left the module out until the clock caught up. Nothing was wrong in
-- the data; the first click had always worked.

-- The modules a company can use right now, with what the menu needs to draw them.
-- SECURITY INVOKER: the caller's own access to org_modules decides what comes back.
create function public.org_active_modules(p_org uuid)
returns table (module_key text, name text, sort_order int, standalone_url text, category text, company_wide boolean)
language sql stable security invoker set search_path = '' as $$
  select om.module_key, m.name, m.sort_order, m.standalone_url, m.category, m.company_wide
    from public.org_modules om
    join public.modules m on m.key = om.module_key
   where om.org_id = p_org and om.active and m.status <> 'retired'
     and om.starts_at <= now() and (om.ends_at is null or om.ends_at > now())
   order by m.sort_order
$$;
revoke all on function public.org_active_modules(uuid) from public, anon;
grant execute on function public.org_active_modules(uuid) to authenticated;

-- Same list as before, with "on" and "ended" worked out here for each module.
create or replace function public.admin_list_orgs() returns jsonb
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
                             'billed', om.stripe_subscription_id is not null,
                             'on', om.active and om.starts_at <= now() and (om.ends_at is null or om.ends_at > now()),
                             'ended', om.active and om.ends_at is not null and om.ends_at <= now())
                             order by om.module_key)
                             from public.org_modules om where om.org_id = o.id), '[]'::jsonb)
    ) order by o.name)
    from public.organizations o), '[]'::jsonb);
end $$;
