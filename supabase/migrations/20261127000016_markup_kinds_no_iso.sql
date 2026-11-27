-- Piping isometrics are drawn in the Piping Drawings module (IsoSketch), not as viewer markups.
delete from public.document_markups where kind in ('pipe','symbol','weld');
alter table public.document_markups drop constraint if exists document_markups_kind_check;
alter table public.document_markups add constraint document_markups_kind_check check (kind in (
  'pen','highlight','text','callout','cloud','arrow','line','rect','ellipse','polygon',
  'measure_length','measure_area','stamp','signature','note','shape','textbox','dimension'));
