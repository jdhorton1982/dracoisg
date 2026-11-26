-- =====================================================================
-- Draco Core — Phase 1 foundation
-- Accounts, organizations, members, invitations, roles, module catalog,
-- entitlements, MFA enforcement and audit log.
--
-- Rules:
--   * Every table has RLS. Writes to membership, org settings, invitations
--     and the audit log go through SECURITY DEFINER functions that check
--     role + MFA and write an audit row. Clients never write those tables.
--   * org_modules (entitlements) is written only by the service role
--     (billing webhook / contract admin). Clients can only read it.
--   * When an org requires MFA, members must hold an aal2 session to read
--     or change anything in that org — enforced here, not in the browser.
-- =====================================================================

create extension if not exists citext with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type public.org_role as enum ('owner', 'admin', 'manager', 'inspector', 'auditor', 'viewer');
create type public.plan_type as enum ('none', 'single_app', 'suite');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       extensions.citext not null,
  full_name   text check (full_name is null or length(full_name) <= 120),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.organizations (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null check (length(btrim(name)) between 2 and 120),
  slug                   extensions.citext not null unique
                           check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  plan_type              public.plan_type not null default 'none',
  require_mfa            boolean not null default false,
  allowed_email_domains  extensions.citext[] not null default '{}',
  stripe_customer_id     text unique,
  created_by             uuid references auth.users (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table public.org_members (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.org_role not null default 'viewer',
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user_idx on public.org_members (user_id);

create table public.org_invitations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  email        extensions.citext not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role         public.org_role not null default 'inspector' check (role <> 'owner'),
  invited_by   uuid references auth.users (id) on delete set null,
  status       text not null default 'pending'
                 check (status in ('pending', 'accepted', 'revoked')),
  expires_at   timestamptz not null default now() + interval '14 days',
  accepted_at  timestamptz,
  created_at   timestamptz not null default now()
);
create unique index org_invitations_one_pending
  on public.org_invitations (org_id, email) where status = 'pending';
create index org_invitations_email_idx on public.org_invitations (email) where status = 'pending';

create table public.modules (
  key             text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name            text not null,
  category        text not null,
  description     text,
  status          text not null default 'live' check (status in ('live', 'development', 'retired')),
  standalone_url  text,
  sort_order      int not null default 100
);

create table public.org_modules (
  org_id                  uuid not null references public.organizations (id) on delete cascade,
  module_key              text not null references public.modules (key),
  source                  text not null check (source in ('subscription', 'contract', 'comp', 'trial')),
  active                  boolean not null default true,
  starts_at               timestamptz not null default now(),
  ends_at                 timestamptz,
  stripe_subscription_id  text,
  updated_at              timestamptz not null default now(),
  primary key (org_id, module_key)
);

create table public.audit_log (
  id           bigint generated always as identity primary key,
  org_id       uuid references public.organizations (id) on delete set null,
  actor_id     uuid,
  action       text not null,
  target_type  text,
  target_id    text,
  details      jsonb not null default '{}'::jsonb,
  aal          text,
  created_at   timestamptz not null default now()
);
create index audit_log_org_time_idx on public.audit_log (org_id, created_at desc);
create index audit_log_actor_time_idx on public.audit_log (actor_id, created_at desc);

-- ---------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch      before update on public.profiles      for each row execute function private.touch_updated_at();
create trigger organizations_touch before update on public.organizations for each row execute function private.touch_updated_at();
create trigger org_members_touch   before update on public.org_members   for each row execute function private.touch_updated_at();
create trigger org_modules_touch   before update on public.org_modules   for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------
-- Session / permission helpers (private, not exposed over the API)
-- ---------------------------------------------------------------------
create function private.session_aal() returns text
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1')
$$;

create function private.org_role_of(p_org uuid) returns public.org_role
language sql stable security definer set search_path = '' as $$
  select m.role
  from public.org_members m
  where m.org_id = p_org and m.user_id = auth.uid() and m.status = 'active'
$$;

-- MFA gate: true unless the org requires MFA and this session is not aal2.
create function private.mfa_ok(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select not o.require_mfa or private.session_aal() = 'aal2'
       from public.organizations o where o.id = p_org),
    false)
$$;

-- Active member AND passes the org's MFA rule.
create function private.can_access_org(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.org_role_of(p_org) is not null and private.mfa_ok(p_org)
$$;

create function private.has_org_role(p_org uuid, p_roles public.org_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.org_role_of(p_org) = any (p_roles) and private.mfa_ok(p_org)
$$;

create function private.audit(
  p_org uuid, p_action text, p_target_type text, p_target_id text, p_details jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details, aal)
  values (p_org, auth.uid(), p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb),
          private.session_aal())
$$;

revoke all on all functions in schema private from public;
grant execute on function
  private.session_aal(),
  private.org_role_of(uuid),
  private.mfa_ok(uuid),
  private.can_access_org(uuid),
  private.has_org_role(uuid, public.org_role[])
to authenticated;

-- ---------------------------------------------------------------------
-- Profile row for every new auth user
-- ---------------------------------------------------------------------
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''),
          nullif(left(coalesce(new.raw_user_meta_data ->> 'full_name',
                               new.raw_user_meta_data ->> 'name', ''), 120), ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.organizations   enable row level security;
alter table public.org_members     enable row level security;
alter table public.org_invitations enable row level security;
alter table public.modules         enable row level security;
alter table public.org_modules     enable row level security;
alter table public.audit_log       enable row level security;

-- Clients never write these tables directly; functions below do.
revoke insert, update, delete on public.organizations, public.org_members,
  public.org_invitations, public.org_modules, public.audit_log, public.modules
  from anon, authenticated;
revoke insert, delete on public.profiles from anon, authenticated;
revoke update on public.profiles from anon, authenticated;
grant update (full_name) on public.profiles to authenticated;
revoke all on all tables in schema public from anon;
grant select on public.modules to anon;

-- profiles: yourself, plus people you share an accessible org with
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.org_members them
      where them.user_id = profiles.id
        and private.can_access_org(them.org_id)
    )
  );
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy organizations_select on public.organizations for select to authenticated
  using (private.can_access_org(id));

create policy org_members_select on public.org_members for select to authenticated
  using (private.can_access_org(org_id));

create policy org_invitations_select on public.org_invitations for select to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']::public.org_role[]));

create policy modules_select on public.modules for select to anon, authenticated
  using (true);

create policy org_modules_select on public.org_modules for select to authenticated
  using (private.can_access_org(org_id));

create policy audit_log_select on public.audit_log for select to authenticated
  using (
    (org_id is not null and private.has_org_role(org_id, array['owner', 'admin']::public.org_role[]))
    or (org_id is null and actor_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------------
-- Public API functions (RPC)
-- ---------------------------------------------------------------------

-- Entitlement check other code will use: is this org entitled to a module?
-- Returns false for callers who can't access the org.
create function public.org_has_module(p_org uuid, p_module text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_access_org(p_org) and exists (
    select 1 from public.org_modules om
    where om.org_id = p_org and om.module_key = p_module and om.active
      and om.starts_at <= now() and (om.ends_at is null or om.ends_at > now())
  )
$$;

create function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_org public.organizations;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if (select count(*) from public.org_members where user_id = v_uid and role = 'owner') >= 10 then
    raise exception 'organization limit reached' using errcode = 'P0001';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (btrim(p_name), lower(btrim(p_slug)), v_uid)
  returning * into v_org;

  insert into public.org_members (org_id, user_id, role) values (v_org.id, v_uid, 'owner');
  perform private.audit(v_org.id, 'org.created', 'organization', v_org.id::text,
                        jsonb_build_object('name', v_org.name, 'slug', v_org.slug));
  return v_org;
end $$;

create function public.update_organization(
  p_org uuid, p_name text default null, p_require_mfa boolean default null,
  p_allowed_email_domains text[] default null
) returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.organizations;
  v_new public.organizations;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- Turning MFA on requires the admin to be MFA-verified, so they can't lock themselves out.
  if p_require_mfa is true and private.session_aal() <> 'aal2' then
    raise exception 'verify MFA on your own account before requiring it' using errcode = '42501';
  end if;

  select * into v_old from public.organizations where id = p_org for update;

  update public.organizations set
    name = coalesce(btrim(p_name), name),
    require_mfa = coalesce(p_require_mfa, require_mfa),
    allowed_email_domains = coalesce(
      (select array_agg(distinct lower(btrim(d)))::extensions.citext[]
         from unnest(p_allowed_email_domains) d where btrim(d) <> ''),
      case when p_allowed_email_domains is not null then '{}'::extensions.citext[] end,
      allowed_email_domains)
  where id = p_org
  returning * into v_new;

  perform private.audit(p_org, 'org.updated', 'organization', p_org::text,
    jsonb_build_object(
      'name', jsonb_build_array(v_old.name, v_new.name),
      'require_mfa', jsonb_build_array(v_old.require_mfa, v_new.require_mfa),
      'allowed_email_domains', jsonb_build_array(v_old.allowed_email_domains, v_new.allowed_email_domains)));
  return v_new;
end $$;

create function public.invite_member(p_org uuid, p_email text, p_role public.org_role default 'inspector')
returns public.org_invitations
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.org_invitations;
  v_email text := lower(btrim(p_email));
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_role = 'owner' then
    raise exception 'ownership is transferred, not invited' using errcode = '22023';
  end if;
  if p_role = 'admin' and private.org_role_of(p_org) <> 'owner' then
    raise exception 'only an owner can invite an admin' using errcode = '42501';
  end if;
  if exists (select 1 from public.org_members m join public.profiles p on p.id = m.user_id
             where m.org_id = p_org and p.email = v_email) then
    raise exception 'already a member' using errcode = '23505';
  end if;

  -- replace any older pending invite for the same address
  update public.org_invitations set status = 'revoked'
   where org_id = p_org and email = v_email and status = 'pending';

  insert into public.org_invitations (org_id, email, role, invited_by)
  values (p_org, v_email, p_role, auth.uid())
  returning * into v_inv;

  perform private.audit(p_org, 'member.invited', 'invitation', v_inv.id::text,
                        jsonb_build_object('email', v_email, 'role', p_role));
  return v_inv;
end $$;

create function public.revoke_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_inv public.org_invitations;
begin
  select * into v_inv from public.org_invitations where id = p_invitation;
  if v_inv.id is null
     or not private.has_org_role(v_inv.org_id, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.org_invitations set status = 'revoked' where id = p_invitation and status = 'pending';
  perform private.audit(v_inv.org_id, 'member.invite_revoked', 'invitation', p_invitation::text,
                        jsonb_build_object('email', v_inv.email));
end $$;

-- Invitations addressed to the signed-in user's verified email.
create function public.my_pending_invitations()
returns table (id uuid, org_id uuid, org_name text, role public.org_role, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.org_id, o.name, i.role, i.expires_at
  from public.org_invitations i
  join public.organizations o on o.id = i.org_id
  join auth.users u on u.id = auth.uid()
  where i.status = 'pending' and i.expires_at > now()
    and u.email_confirmed_at is not null
    and i.email = lower(u.email)
$$;

create function public.accept_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.org_invitations;
  v_email text;
  v_confirmed timestamptz;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_uid;

  select * into v_inv from public.org_invitations where id = p_invitation for update;
  if v_inv.id is null or v_inv.status <> 'pending' or v_inv.expires_at <= now()
     or v_confirmed is null or v_inv.email <> v_email then
    raise exception 'invitation not valid for this account' using errcode = '42501';
  end if;

  insert into public.org_members (org_id, user_id, role)
  values (v_inv.org_id, v_uid, v_inv.role)
  on conflict (org_id, user_id) do nothing;

  update public.org_invitations set status = 'accepted', accepted_at = now() where id = p_invitation;
  perform private.audit(v_inv.org_id, 'member.joined', 'user', v_uid::text,
                        jsonb_build_object('role', v_inv.role, 'invitation', p_invitation));
end $$;

create function public.set_member_role(p_org uuid, p_user uuid, p_role public.org_role) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_my_role public.org_role := private.org_role_of(p_org);
  v_target_role public.org_role;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select role into v_target_role from public.org_members where org_id = p_org and user_id = p_user for update;
  if v_target_role is null then raise exception 'not a member' using errcode = 'P0002'; end if;

  if v_my_role <> 'owner' and (v_target_role in ('owner', 'admin') or p_role in ('owner', 'admin')) then
    raise exception 'only an owner can change owners or admins' using errcode = '42501';
  end if;
  if v_target_role = 'owner' and p_role <> 'owner'
     and (select count(*) from public.org_members
          where org_id = p_org and role = 'owner' and status = 'active') <= 1 then
    raise exception 'an organization needs at least one owner' using errcode = 'P0001';
  end if;

  update public.org_members set role = p_role where org_id = p_org and user_id = p_user;
  perform private.audit(p_org, 'member.role_changed', 'user', p_user::text,
                        jsonb_build_object('from', v_target_role, 'to', p_role));
end $$;

create function public.remove_member(p_org uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_my_role public.org_role := private.org_role_of(p_org);
  v_target_role public.org_role;
  v_self boolean := p_user = auth.uid();
begin
  if v_my_role is null or not private.mfa_ok(p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_self and v_my_role not in ('owner', 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select role into v_target_role from public.org_members where org_id = p_org and user_id = p_user for update;
  if v_target_role is null then raise exception 'not a member' using errcode = 'P0002'; end if;
  if not v_self and v_my_role <> 'owner' and v_target_role in ('owner', 'admin') then
    raise exception 'only an owner can remove owners or admins' using errcode = '42501';
  end if;
  if v_target_role = 'owner'
     and (select count(*) from public.org_members
          where org_id = p_org and role = 'owner' and status = 'active') <= 1 then
    raise exception 'an organization needs at least one owner' using errcode = 'P0001';
  end if;

  delete from public.org_members where org_id = p_org and user_id = p_user;
  perform private.audit(p_org, case when v_self then 'member.left' else 'member.removed' end,
                        'user', p_user::text, jsonb_build_object('role', v_target_role));
end $$;

-- Client-reported auth events (sign-in, sign-out, MFA changes). Fixed list only.
create function public.log_auth_event(p_action text, p_org uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_action not in ('auth.sign_in', 'auth.sign_out', 'auth.mfa_enrolled',
                      'auth.mfa_verified', 'auth.mfa_removed') then
    raise exception 'unknown event' using errcode = '22023';
  end if;
  if p_org is not null and private.org_role_of(p_org) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform private.audit(p_org, p_action, 'user', auth.uid()::text, '{}'::jsonb);
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.org_has_module(uuid, text),
  public.create_organization(text, text),
  public.update_organization(uuid, text, boolean, text[]),
  public.invite_member(uuid, text, public.org_role),
  public.revoke_invitation(uuid),
  public.my_pending_invitations(),
  public.accept_invitation(uuid),
  public.set_member_role(uuid, uuid, public.org_role),
  public.remove_member(uuid, uuid),
  public.log_auth_event(text, uuid)
to authenticated;

-- Future functions created in public are not callable by anon/authenticated
-- until explicitly granted.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Module catalog (edit names/status as needed)
-- ---------------------------------------------------------------------
insert into public.modules (key, name, category, status, standalone_url, sort_order) values
  ('hotpass',     'HotPassQC',     'Contractor QC',           'live',        null,                     10),
  ('sparky',      'SparkyQC',      'Contractor QC',           'live',        null,                     20),
  ('millwright',  'MillwrightQC',  'Contractor QC',           'live',        null,                     30),
  ('turnaround',  'TurnaroundQC',  'Contractor QC',           'live',        null,                     40),
  ('codeshop',    'CodeShopQC',    'Contractor QC',           'live',        null,                     50),
  ('rowqc',       'ROW QC',        'Owner & field reporting', 'live',        null,                     60),
  ('greentag',    'GreenTagQC',    'Owner & field reporting', 'live',        null,                     70),
  ('isosketch',   'IsoSketch',     'Drawing tools',           'live',        'https://isosketch.io',   80),
  ('voltsketch',  'VoltSketch',    'Drawing tools',           'live',        'https://voltsketch.io',  90),
  ('dracobuild',  'Draco Build',   'Project & operations',    'development', null,                    100),
  ('laydownmc',   'Laydown MC',    'Project & operations',    'development', null,                    110),
  ('groundworks', 'GroundWorks',   'Project & operations',    'development', null,                    120),
  ('submittalhq', 'Submittal HQ',  'Project & operations',    'development', null,                    130),
  ('weldaudit',   'WeldAudit',     'Contractor QC',           'development', null,                    140);
