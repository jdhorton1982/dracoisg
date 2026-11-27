-- Draco names its modules by what they do, not after the standalone products
-- (decided 2026-11-27). Keys change too, so product names don't surface in the
-- API, the MCP connector or entitlement checks. No org has a module switched on
-- yet (org_modules is empty), so the keys can change in place.
--
-- The drawing modules lose their standalone_url: opening them in the shell would
-- show the standalone product's own branding. They come back when each has a
-- Draco-module mode, as Mechanical QC (the former Millwright QC) does.

do $$
begin
  if exists (select 1 from public.org_modules) then
    raise exception 'org_modules has rows - rename keys with a mapping that updates them too';
  end if;
end $$;

update public.modules m set key = v.new_key, name = v.name, category = v.category,
       description = v.description, sort_order = v.sort_order,
       standalone_url = case when v.new_key = 'mechanical_qc' then m.standalone_url else null end
from (values
  ('dracobuild',  'project_management',  'Project Management',     'Project management', 1,   'Estimating, proposals, RFIs, change orders and submittals, from bid to closeout.'),
  ('submittalhq', 'submittals',          'Submittals',             'Project management', 5,   'Reads drawings and documents, finds the submittal documents each piece of equipment needs and compiles the package.'),
  ('hotpass',     'welding_qc',          'Welding QC',             'Quality control',    10,  'Pipeline and facility welding quality control.'),
  ('sparky',      'electrical_qc',       'Electrical QC',          'Quality control',    20,  'Electrical contractor facility quality control.'),
  ('millwright',  'mechanical_qc',       'Mechanical QC',          'Quality control',    30,  'Plant and facility mechanical quality control: alignment, soft foot, torque, vibration, balancing and run-in.'),
  ('turnaround',  'turnaround_qc',       'Turnaround & Outage QC', 'Quality control',    40,  'Plant and refinery quality control for planned outages and daily maintenance.'),
  ('groundworks', 'civil_qc',            'Civil QC',               'Quality control',    45,  'Civil quality control documentation.'),
  ('codeshop',    'shop_qc',             'Fabrication Shop QC',    'Quality control',    50,  'ASME code shop documentation plus front-office duties.'),
  ('greentag',    'quality_program',     'Quality Program',        'Quality control',    55,  'The company quality program in one place: forms, documents and sign-offs.'),
  ('rowqc',       'row_progress',        'Right-of-Way Progress',  'Quality control',    60,  'Pipeline and utility projects stationed by survey, with progress tracked for every activity.'),
  ('isosketch',   'piping_drawings',     'Piping Drawings',        'Drawing tools',      80,  'Create and redline isometric drawings for pipeline, facility and turnaround work.'),
  ('voltsketch',  'electrical_drawings', 'Electrical Drawings',    'Drawing tools',      90,  'One-lines, load calculations, redlines and general drawings for electrical work.'),
  ('laydownmc',   'materials',           'Materials Management',   'Materials & field operations', 110, 'Vendors, orders, receiving, MTRs, tracking, usage and forecast analytics for the whole project.'),
  ('fieldops',    'field_ops',           'Field Operations',       'Materials & field operations', 125, 'Daily tickets, equipment usage, timesheets, onboarding and man-hour analytics.'),
  ('weldaudit',   'weld_audit',          'Weld Audit',             'Quality control',    140, 'Contractor weld audit (in development).')
) as v(old_key, new_key, name, category, sort_order, description)
where m.key = v.old_key;

do $$
declare left_over text;
begin
  select string_agg(key, ', ') into left_over from public.modules
   where key in ('dracobuild','submittalhq','hotpass','sparky','millwright','turnaround','groundworks','codeshop','greentag','rowqc','isosketch','voltsketch','laydownmc','fieldops','weldaudit');
  if left_over is not null then raise exception 'not renamed: %', left_over; end if;
end $$;
