-- Viewer: Visio / Bluebeam shapes and IsoSketch tools (shape, text box, dimension, pipe run, piping symbol, weld marker).
alter table public.document_markups drop constraint document_markups_kind_check;
alter table public.document_markups add constraint document_markups_kind_check check (kind in (
  'pen', 'highlight', 'text', 'callout', 'cloud', 'arrow', 'line', 'rect', 'ellipse', 'polygon', 'measure_length', 'measure_area',
  'stamp', 'signature', 'note', 'shape', 'textbox', 'dimension', 'pipe', 'symbol', 'weld'));
