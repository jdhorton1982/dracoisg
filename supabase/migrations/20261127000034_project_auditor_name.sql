-- Weld Audit becomes Project Auditor (2026-11-27): a tool that audits a whole
-- project to make sure every required record has been captured, not welds only.
-- The key stays 'weld_audit' so companies that picked or hold it keep it.
update public.modules set name = 'Project Auditor',
  description = 'Runs audits on a project to make sure every required record has been captured (in development).'
where key = 'weld_audit';
