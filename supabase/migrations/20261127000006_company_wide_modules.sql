-- "Every company" covers the whole business (2026-11-27): everything a company
-- does that one program can manage, in four areas, used whatever the industry.
--   Business            Clients & Business Development, Estimating & Bidding,
--                       Contracts & Subcontractors, Job Costing & Billing
--   Projects            Project Management, Scheduling, Document Control, Submittals
--   People & equipment  Workforce & Training, Safety, Equipment & Fleet, Field Operations
--   Quality & materials Quality Program, Materials & Procurement
alter table public.modules add column if not exists company_wide boolean not null default false;
comment on column public.modules.company_wide is 'Used by every company whatever its industry; shown once under "Every company" and listed under every industry.';

insert into public.modules (key, name, category, description, status, sort_order) values
  ('crm',              'Clients & Business Development', 'Business', 'Clients, contacts, leads and the bid pipeline: who you are chasing, what is due and what you have won.', 'development', 2),
  ('estimating',       'Estimating & Bidding',           'Business', 'Takeoffs, labor, equipment and material rates, bid tabs and proposals, turned into the project budget when you win.', 'development', 3),
  ('contracts',        'Contracts & Subcontractors',     'Business', 'Prime contracts, subcontracts and POs, insurance certificates, prequalification and compliance documents.', 'development', 4),
  ('job_cost',         'Job Costing & Billing',          'Business', 'Budgets and cost codes, committed and actual cost, pay applications, invoicing and accounting integration.', 'development', 6),
  ('scheduling',       'Scheduling',                     'Projects', 'Project schedules, three-week look-aheads and crew assignments, with progress from the field.', 'development', 7),
  ('document_control', 'Document Control',               'Projects', 'Drawings, specs and procedures with revision control, transmittals and who has the current copy.', 'development', 8),
  ('workforce',        'Workforce & Training',           'People & equipment', 'Personnel files, certifications and qualifications, training records, onboarding and expiry alerts.', 'development', 112),
  ('safety',           'Safety',                         'People & equipment', 'JSAs, toolbox talks, permits, observations, incidents and corrective actions.', 'development', 114),
  ('equipment',        'Equipment & Fleet',              'People & equipment', 'Owned and rented equipment and vehicles: location, hours, inspections, maintenance and calibration.', 'development', 116)
on conflict (key) do nothing;

update public.modules set category = 'Projects', company_wide = true, sort_order = 5,
  description = 'Projects, RFIs, change orders, meeting minutes, daily logs and closeout.' where key = 'project_management';
update public.modules set category = 'Projects', company_wide = true, sort_order = 9 where key = 'submittals';
update public.modules set category = 'Quality & materials', company_wide = true, sort_order = 120 where key = 'quality_program';
update public.modules set category = 'Quality & materials', company_wide = true, sort_order = 122, name = 'Materials & Procurement',
  description = 'Vendors, requisitions and purchase orders, receiving, MTRs, material tracking, usage and forecasts.' where key = 'materials';
update public.modules set category = 'People & equipment', company_wide = true, sort_order = 118,
  description = 'Daily tickets, timesheets, crew reports and man-hour analytics.' where key = 'field_ops';
update public.modules set company_wide = true
 where key in ('crm','estimating','contracts','job_cost','scheduling','document_control','workforce','safety','equipment');

-- List every company-wide module under every industry or sector (not the
-- Oil & Gas parent), recommended so a new company starts with them picked.
insert into public.industry_modules (industry_key, module_key, recommended, sort_order)
select i.key, m.key, true, m.sort_order
  from public.industries i cross join public.modules m
 where m.company_wide
   and not exists (select 1 from public.industries c where c.parent_key = i.key)
on conflict (industry_key, module_key) do update set recommended = true, sort_order = excluded.sort_order;
