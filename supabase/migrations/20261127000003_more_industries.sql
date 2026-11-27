-- Industries served, expanded (2026-11-27): renewables, pharmaceutical & life
-- sciences and telecom, plus the industries named in the project brief.
-- Gas distribution sits under Utilities and roadwork under Civil.
insert into public.industries (key, name, parent_key, description, sort_order) values
  ('chemical',      'Chemical & Petrochemical',          null, 'Chemical and petrochemical plants: projects, turnarounds and maintenance.', 15),
  ('nuclear',       'Nuclear',                           null, 'Nuclear generation and fuel-cycle facilities: new build, outages and maintenance.', 42),
  ('renewables',    'Renewables',                        null, 'Solar, wind and battery energy storage.', 44),
  ('telecom',       'Telecom',                           null, 'Fiber, towers, small cells and network facilities.', 55),
  ('commercial',    'Commercial',                        null, 'Office, retail, industrial and multi-family buildings.', 62),
  ('residential',   'Residential',                       null, 'Single-family and residential developments.', 64),
  ('data_centers',  'Data Centers',                      null, 'Mission-critical data center construction and commissioning.', 66),
  ('healthcare',    'Hospitals & Healthcare',            null, 'Hospitals, clinics and other healthcare facilities.', 68),
  ('pharma_life_sciences', 'Pharmaceutical & Life Sciences', null, 'Pharmaceutical, biotech and laboratory facilities.', 70),
  ('fabrication',   'Fabrication & Manufacturing',       null, 'Fabrication shops, ASME code work and manufacturing plants.', 72),
  ('maritime',      'Maritime',                          null, 'Shipbuilding, ports and offshore.', 74),
  ('government',    'Federal & Government',              null, 'Federal, state and local government projects.', 80);

insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select i.key, m.key, true, m.sort_order
  from public.industries i
  cross join (values ('project_management', 1), ('submittals', 5), ('quality_program', 55),
                     ('materials', 110), ('field_ops', 125)) as m(key, sort_order)
 where i.key in ('chemical','nuclear','renewables','telecom','commercial','residential','data_centers',
                 'healthcare','pharma_life_sciences','fabrication','maritime','government');

insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select v.industry, v.module, v.recommended, mo.sort_order
  from (values
    ('chemical', 'turnaround_qc', true), ('chemical', 'welding_qc', true), ('chemical', 'mechanical_qc', true),
    ('chemical', 'electrical_qc', true), ('chemical', 'piping_drawings', true), ('chemical', 'shop_qc', true),
    ('chemical', 'civil_qc', false), ('chemical', 'electrical_drawings', false),
    ('nuclear', 'welding_qc', true), ('nuclear', 'mechanical_qc', true), ('nuclear', 'electrical_qc', true),
    ('nuclear', 'piping_drawings', true), ('nuclear', 'turnaround_qc', true), ('nuclear', 'shop_qc', true),
    ('nuclear', 'civil_qc', false), ('nuclear', 'electrical_drawings', false),
    ('renewables', 'electrical_qc', true), ('renewables', 'electrical_drawings', true), ('renewables', 'civil_qc', true),
    ('renewables', 'mechanical_qc', true), ('renewables', 'row_progress', false), ('renewables', 'welding_qc', false),
    ('telecom', 'electrical_qc', true), ('telecom', 'civil_qc', true), ('telecom', 'electrical_drawings', true),
    ('telecom', 'row_progress', true),
    ('commercial', 'civil_qc', true), ('commercial', 'electrical_qc', true), ('commercial', 'mechanical_qc', true),
    ('commercial', 'electrical_drawings', false), ('commercial', 'welding_qc', false),
    ('residential', 'civil_qc', true), ('residential', 'electrical_qc', true), ('residential', 'electrical_drawings', false),
    ('data_centers', 'electrical_qc', true), ('data_centers', 'mechanical_qc', true), ('data_centers', 'electrical_drawings', true),
    ('data_centers', 'civil_qc', true), ('data_centers', 'welding_qc', false), ('data_centers', 'piping_drawings', false),
    ('healthcare', 'electrical_qc', true), ('healthcare', 'mechanical_qc', true), ('healthcare', 'civil_qc', true),
    ('healthcare', 'piping_drawings', false), ('healthcare', 'electrical_drawings', false),
    ('pharma_life_sciences', 'mechanical_qc', true), ('pharma_life_sciences', 'electrical_qc', true),
    ('pharma_life_sciences', 'welding_qc', true), ('pharma_life_sciences', 'piping_drawings', true),
    ('pharma_life_sciences', 'civil_qc', false), ('pharma_life_sciences', 'shop_qc', false),
    ('fabrication', 'shop_qc', true), ('fabrication', 'welding_qc', true), ('fabrication', 'mechanical_qc', false),
    ('fabrication', 'piping_drawings', false), ('fabrication', 'electrical_qc', false),
    ('maritime', 'welding_qc', true), ('maritime', 'mechanical_qc', true), ('maritime', 'electrical_qc', true),
    ('maritime', 'shop_qc', true), ('maritime', 'civil_qc', false), ('maritime', 'piping_drawings', false),
    ('government', 'civil_qc', true), ('government', 'electrical_qc', true), ('government', 'mechanical_qc', true),
    ('government', 'welding_qc', false), ('government', 'electrical_drawings', false), ('government', 'row_progress', false)
  ) as v(industry, module, recommended)
  join public.modules mo on mo.key = v.module;
