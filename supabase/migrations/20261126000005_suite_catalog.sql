-- Suite scope from Jacob, 2026-11-26: Draco's core is Project Management
-- (estimating, proposals, RFIs, change orders, submittals) from bid to closeout;
-- QC and field modules are added if the company chooses.
insert into public.modules (key, name, category, status, sort_order) values
  ('fieldops', 'Field Ops', 'Materials & field operations', 'development', 125)
on conflict (key) do nothing;

update public.modules m set name = v.name, category = v.category, description = v.description, sort_order = v.sort
from (values
  ('dracobuild',  'Draco Project Management', 'Project management', 1,
   'Estimating, bids, proposals, RFIs, change orders and submittals — develop bids, win them and carry the project through closeout.'),
  ('submittalhq', 'SubmittalHQ', 'Project management', 5,
   'Reads uploaded drawings and documents, finds the submittal documents each piece of equipment needs and compiles the submittal packages.'),
  ('hotpass',     'Hot Pass QC', 'Quality control', 10, 'Pipeline and facility welding quality control.'),
  ('sparky',      'Sparky QC', 'Quality control', 20, 'Electrical contractor facility quality control.'),
  ('millwright',  'Millwright QC', 'Quality control', 30, 'Plant and facility quality control for industrial applications.'),
  ('turnaround',  'Turnaround QC', 'Quality control', 40, 'Plant and refinery quality control for planned outages and daily use.'),
  ('groundworks', 'GroundworkQC', 'Quality control', 45, 'Civil quality control documentation.'),
  ('codeshop',    'CodeShop QC', 'Quality control', 50, 'ASME code shop documentation and front-office management.'),
  ('greentag',    'GreentagQC', 'Quality control', 55, 'Run the company quality program in one place: forms, documents and sign-offs.'),
  ('rowqc',       'ROW QC', 'Quality control', 60, 'Large and small pipeline and utility projects stationed by survey, with progress tracked for every activity.'),
  ('isosketch',   'IsoSketch', 'Drawing tools', 80, 'Create and redline drawings for pipeline, facility and turnaround work.'),
  ('voltsketch',  'VoltSketch', 'Drawing tools', 90, 'One-lines, load calculations, redlines and general drawings for electrical work.'),
  ('laydownmc',   'Laydown MC', 'Materials & field operations', 110, 'Materials for the whole project: vendors, orders, receiving, MTRs and documents, tracking, usage and forecasts.'),
  ('fieldops',    'Field Ops', 'Materials & field operations', 125, 'Daily tickets, equipment usage, timesheets, onboarding and man-hour analytics.')
) as v(key, name, category, sort, description)
where m.key = v.key;
