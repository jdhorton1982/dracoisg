-- 024: QC for the other trades. Civil QC goes live; six more trade QC modules
-- join it. Their record tabs are Draco's own configs (scripts/qc-trades.mjs),
-- run by the same QC screen and stored in qc_records like every QC module.

update public.modules
   set status = 'live',
       description = 'Earthwork and compaction, underground utilities, concrete, paving and roadwork, piles and drilled shafts'
 where key = 'civil_qc';

insert into public.modules (key, name, category, description, status, sort_order) values
  ('building_qc', 'Building QC', 'Quality control',
   'AHJ and special inspections, structure, envelope, firestopping, above-ceiling and close-in, infection control', 'live', 46),
  ('residential_qc', 'Residential QC', 'Quality control',
   'Lot-by-lot stage inspections, post-tension, energy tests, municipal inspections and warranty', 'live', 47),
  ('hvac_plumbing_qc', 'HVAC & Plumbing QC', 'Quality control',
   'Plumbing and backflow tests, med gas, duct leakage, hydronic and refrigerant, start-up, TAB, controls and dampers', 'live', 48),
  ('utility_td_qc', 'Power Line & Substation QC', 'Quality control',
   'Structures, foundations, stringing and splices, grounding, substation equipment and acceptance testing', 'live', 52),
  ('gas_distribution_qc', 'Gas Distribution QC', 'Quality control',
   'Mains and services, fusion joints, meter sets and regulator stations, testing, OQ and gas-in', 'live', 54),
  ('commissioning_qc', 'Commissioning QC', 'Quality control',
   'Cx levels 1 to 5, load banks, infrared scans, issues log and owner handover', 'live', 56)
on conflict (key) do update set name = excluded.name, category = excluded.category,
  description = excluded.description, status = excluded.status, sort_order = excluded.sort_order;

insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select i, m, true, s from (values
  ('commercial','building_qc',46), ('healthcare','building_qc',46), ('government','building_qc',46),
  ('data_centers','building_qc',46), ('pharma_life_sciences','building_qc',46),
  ('residential','residential_qc',47),
  ('commercial','hvac_plumbing_qc',48), ('healthcare','hvac_plumbing_qc',48), ('data_centers','hvac_plumbing_qc',48),
  ('residential','hvac_plumbing_qc',48), ('government','hvac_plumbing_qc',48), ('pharma_life_sciences','hvac_plumbing_qc',48),
  ('utilities','utility_td_qc',52), ('power_plants','utility_td_qc',52), ('renewables','utility_td_qc',52),
  ('utilities','gas_distribution_qc',54), ('oil_gas_midstream','gas_distribution_qc',54),
  ('data_centers','commissioning_qc',56), ('healthcare','commissioning_qc',56), ('pharma_life_sciences','commissioning_qc',56),
  ('power_plants','commissioning_qc',56), ('government','commissioning_qc',56)
) v(i, m, s)
where exists (select 1 from public.industries where key = v.i)
on conflict (industry_key, module_key) do nothing;
