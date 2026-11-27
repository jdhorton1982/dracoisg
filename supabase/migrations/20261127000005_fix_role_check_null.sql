-- SECURITY FIX (found 2026-11-27 while testing industries).
-- private.has_org_role() and private.can_access_org() returned NULL, not false,
-- for a user with no membership in the company (org_role_of() is NULL, and
-- NULL = ANY(...) is NULL). Every SECURITY DEFINER RPC guards with
--   if not private.has_org_role(...) then raise ...
-- and NOT NULL is NULL, so the guard did not fire: any signed-in user could call
-- update_organization, invite_member, set_member_role, remove_member, the Creator
-- save/publish functions, set_org_industries and set_org_module_picks on a company
-- they don't belong to. RLS policies were not affected (NULL fails a USING clause).
-- No customer orgs existed when this was found. Both helpers now return false.
create or replace function private.has_org_role(p_org uuid, p_roles public.org_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.org_role_of(p_org) = any (p_roles) and private.mfa_ok(p_org), false)
$$;

create or replace function private.can_access_org(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.org_role_of(p_org) is not null and private.mfa_ok(p_org), false)
$$;
