-- The signed-in user's own memberships, including orgs they can't open yet
-- because the org requires MFA and this session isn't MFA-verified.
-- Lets the app say "verify MFA to open Acme" instead of showing nothing.
create function public.my_org_access()
returns table (org_id uuid, org_name text, role public.org_role, plan_type public.plan_type,
               require_mfa boolean, accessible boolean)
language sql stable security definer set search_path = '' as $$
  select o.id, o.name, m.role, o.plan_type, o.require_mfa,
         (not o.require_mfa or private.session_aal() = 'aal2')
  from public.org_members m
  join public.organizations o on o.id = m.org_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by o.name
$$;

revoke execute on function public.my_org_access() from public, anon;
grant execute on function public.my_org_access() to authenticated;
