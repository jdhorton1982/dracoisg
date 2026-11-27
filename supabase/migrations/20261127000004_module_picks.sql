-- Modules a company has picked under its industries (2026-11-27). Picking is the
-- customer's choice of what they want; it does not switch a module on. Switching
-- on stays with billing / the contract admin (org_modules). Picks feed the quote.
create table public.org_module_picks (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  module_key text not null references public.modules (key) on update cascade on delete cascade,
  picked_by  uuid references auth.users (id) on delete set null,
  picked_at  timestamptz not null default now(),
  primary key (org_id, module_key)
);
comment on table public.org_module_picks is 'Modules a company picked (wants in its plan). Not an entitlement; see org_modules.';
alter table public.org_module_picks enable row level security;
create policy org_module_picks_select on public.org_module_picks for select to authenticated
  using (private.can_access_org(org_id));
revoke all on public.org_module_picks from anon, authenticated;
grant select on public.org_module_picks to authenticated;

create function public.set_org_module_picks(p_org uuid, p_modules text[])
returns setof public.org_module_picks
language plpgsql security definer set search_path = '' as $$
declare v_before text[]; v_bad text;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  p_modules := coalesce(p_modules, '{}');
  if cardinality(p_modules) > 60 then raise exception 'too many modules' using errcode = '22023'; end if;
  select string_agg(k, ', ') into v_bad from unnest(p_modules) k
   where not exists (select 1 from public.modules m where m.key = k and m.status <> 'retired');
  if v_bad is not null then raise exception 'unknown module: %', v_bad using errcode = '22023'; end if;

  select coalesce(array_agg(module_key order by module_key), '{}') into v_before
    from public.org_module_picks where org_id = p_org;
  delete from public.org_module_picks where org_id = p_org and module_key <> all (p_modules);
  insert into public.org_module_picks (org_id, module_key, picked_by)
    select p_org, k, auth.uid() from unnest(p_modules) k on conflict do nothing;

  perform private.audit(p_org, 'org.module_picks_set', 'organization', p_org::text,
    jsonb_build_object('modules', jsonb_build_array(to_jsonb(v_before),
      (select to_jsonb(coalesce(array_agg(k order by k), '{}')) from unnest(p_modules) k))));
  return query select * from public.org_module_picks where org_id = p_org;
end $$;
revoke all on function public.set_org_module_picks(uuid, text[]) from public, anon;
grant execute on function public.set_org_module_picks(uuid, text[]) to authenticated;
