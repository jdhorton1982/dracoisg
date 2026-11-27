-- Industries (decided 2026-11-27): customers pick the industries they work in,
-- and the modules are presented under each industry to pick and choose.
-- Oil & Gas has sectors (Upstream, Midstream, Downstream); an industry with
-- sectors is chosen by choosing its sectors.
--
-- Entitlement stays per module (org_modules). Industries decide what a company
-- is shown and offered; a module can sit under several industries.

create table public.industries (
  key         text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name        text not null,
  parent_key  text references public.industries (key),
  description text,
  sort_order  int not null default 100,
  active      boolean not null default true
);
comment on table public.industries is 'Industries and sectors a company can work in. A row with parent_key is a sector of that industry.';

create table public.industry_modules (
  industry_key text not null references public.industries (key) on delete cascade,
  module_key   text not null references public.modules (key) on update cascade on delete cascade,
  recommended  boolean not null default true,
  sort_order   int not null default 100,
  primary key (industry_key, module_key)
);
comment on table public.industry_modules is 'Which modules are offered under an industry or sector. recommended = pre-ticked when a company picks the industry.';

create table public.org_industries (
  org_id       uuid not null references public.organizations (id) on delete cascade,
  industry_key text not null references public.industries (key),
  created_at   timestamptz not null default now(),
  primary key (org_id, industry_key)
);
comment on table public.org_industries is 'Industries/sectors a company works in. Written only through set_org_industries().';

alter table public.industries enable row level security;
alter table public.industry_modules enable row level security;
alter table public.org_industries enable row level security;

create policy industries_select on public.industries for select to anon, authenticated using (true);
create policy industry_modules_select on public.industry_modules for select to anon, authenticated using (true);
create policy org_industries_select on public.org_industries for select to authenticated
  using (private.can_access_org(org_id));

revoke all on public.industries, public.industry_modules, public.org_industries from anon, authenticated;
grant select on public.industries, public.industry_modules to anon, authenticated;
grant select on public.org_industries to authenticated;

-- Owner/admin sets the company's industries. Industries that have sectors can't
-- be picked directly - pick the sectors.
create function public.set_org_industries(p_org uuid, p_industries text[])
returns setof public.org_industries
language plpgsql security definer set search_path = '' as $$
declare
  v_before text[];
  v_bad text;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  p_industries := coalesce(p_industries, '{}');
  if cardinality(p_industries) > 40 then raise exception 'too many industries' using errcode = '22023'; end if;

  select string_agg(k, ', ') into v_bad from unnest(p_industries) k
   where not exists (select 1 from public.industries i where i.key = k and i.active)
      or exists (select 1 from public.industries c where c.parent_key = k);
  if v_bad is not null then
    raise exception 'unknown industry, or an industry chosen by its sectors: %', v_bad using errcode = '22023';
  end if;

  select coalesce(array_agg(industry_key order by industry_key), '{}') into v_before
    from public.org_industries where org_id = p_org;

  delete from public.org_industries where org_id = p_org and industry_key <> all (p_industries);
  insert into public.org_industries (org_id, industry_key)
    select p_org, k from unnest(p_industries) k
    on conflict do nothing;

  perform private.audit(p_org, 'org.industries_set', 'organization', p_org::text,
    jsonb_build_object('industries', jsonb_build_array(to_jsonb(v_before),
      (select to_jsonb(coalesce(array_agg(k order by k), '{}')) from unnest(p_industries) k))));
  return query select * from public.org_industries where org_id = p_org;
end $$;
revoke all on function public.set_org_industries(uuid, text[]) from public, anon;
grant execute on function public.set_org_industries(uuid, text[]) to authenticated;

insert into public.industries (key, name, parent_key, description, sort_order) values
  ('oil_gas',            'Oil & Gas',    null,      'Exploration and production through pipelines, processing and refining.', 10),
  ('oil_gas_upstream',   'Upstream',     'oil_gas', 'Well pads, production facilities, gathering and compression.', 11),
  ('oil_gas_midstream',  'Midstream',    'oil_gas', 'Transmission pipelines, compressor and meter stations, storage.', 12),
  ('oil_gas_downstream', 'Downstream',   'oil_gas', 'Refineries, gas plants and petrochemical units: projects, turnarounds and daily maintenance.', 13),
  ('aerospace',          'Aerospace',    null,      'Aircraft, space and defense manufacturing, assembly and test facilities.', 20),
  ('mining',             'Mining',       null,      'Surface and underground mines, processing plants and their infrastructure.', 30),
  ('power_plants',       'Power Plants', null,      'Gas, coal, renewable and cogeneration plants: construction, outages and maintenance.', 40),
  ('utilities',          'Utilities',    null,      'Electric transmission and distribution, substations, gas distribution and water.', 50),
  ('civil',              'Civil',        null,      'Sitework, roads, bridges, foundations and underground utilities.', 60);

-- Every industry gets the company-wide modules; then each industry's QC set.
insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select i.key, m.key, true, m.sort_order
  from public.industries i
  cross join (values ('project_management', 1), ('submittals', 5), ('quality_program', 55),
                     ('materials', 110), ('field_ops', 125)) as m(key, sort_order)
 where not exists (select 1 from public.industries c where c.parent_key = i.key);

insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select v.industry, v.module, v.recommended, mo.sort_order
  from (values
    ('oil_gas_upstream',   'welding_qc', true),  ('oil_gas_upstream',   'mechanical_qc', true),
    ('oil_gas_upstream',   'electrical_qc', true), ('oil_gas_upstream', 'civil_qc', true),
    ('oil_gas_upstream',   'piping_drawings', true), ('oil_gas_upstream', 'electrical_drawings', false),
    ('oil_gas_upstream',   'shop_qc', false),
    ('oil_gas_midstream',  'welding_qc', true),  ('oil_gas_midstream',  'row_progress', true),
    ('oil_gas_midstream',  'mechanical_qc', true), ('oil_gas_midstream', 'electrical_qc', true),
    ('oil_gas_midstream',  'civil_qc', true),    ('oil_gas_midstream',  'piping_drawings', true),
    ('oil_gas_midstream',  'electrical_drawings', false), ('oil_gas_midstream', 'shop_qc', false),
    ('oil_gas_downstream', 'turnaround_qc', true), ('oil_gas_downstream', 'welding_qc', true),
    ('oil_gas_downstream', 'mechanical_qc', true), ('oil_gas_downstream', 'electrical_qc', true),
    ('oil_gas_downstream', 'piping_drawings', true), ('oil_gas_downstream', 'shop_qc', true),
    ('oil_gas_downstream', 'civil_qc', false),   ('oil_gas_downstream', 'electrical_drawings', false),
    ('aerospace',          'shop_qc', true),     ('aerospace',          'welding_qc', true),
    ('aerospace',          'electrical_qc', true), ('aerospace',        'mechanical_qc', true),
    ('aerospace',          'electrical_drawings', false), ('aerospace',  'civil_qc', false),
    ('mining',             'mechanical_qc', true), ('mining',           'electrical_qc', true),
    ('mining',             'civil_qc', true),    ('mining',             'welding_qc', true),
    ('mining',             'electrical_drawings', false), ('mining',     'piping_drawings', false),
    ('power_plants',       'mechanical_qc', true), ('power_plants',     'electrical_qc', true),
    ('power_plants',       'welding_qc', true),  ('power_plants',       'turnaround_qc', true),
    ('power_plants',       'piping_drawings', true), ('power_plants',   'electrical_drawings', true),
    ('power_plants',       'civil_qc', false),   ('power_plants',       'shop_qc', false),
    ('utilities',          'electrical_qc', true), ('utilities',        'electrical_drawings', true),
    ('utilities',          'row_progress', true), ('utilities',         'civil_qc', true),
    ('utilities',          'welding_qc', false), ('utilities',          'mechanical_qc', false),
    ('civil',              'civil_qc', true),    ('civil',              'row_progress', true),
    ('civil',              'electrical_qc', false), ('civil',           'welding_qc', false)
  ) as v(industry, module, recommended)
  join public.modules mo on mo.key = v.module;
