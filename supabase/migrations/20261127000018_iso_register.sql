-- Piping Drawings register: every weld, material (heat number) and flange
-- callout on a saved drawing, copied out of the drawing on each save so QC
-- module records (weld logs, MTRs, flange torque records) can match to them
-- by project + line number + weld / heat / flange number.
create table public.iso_callouts (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  drawing_id uuid not null references public.iso_drawings(id) on delete cascade,
  line_number text,
  sheet int not null default 1,
  kind text not null check (kind in ('weld', 'material', 'flange')),
  mark text not null,              -- weld no. (W-1), material mark, flange no.
  heat_no text,                    -- heat number on a weld or material callout
  size text, joint text, field boolean not null default false, location text,
  stencil text, weld_date text, nde text, result text,
  description text, rating text, bolts text, torque_spec text, torque text, wrench text, done_by text,
  remark text, complete boolean not null default false
);
create index iso_callouts_drawing on public.iso_callouts (drawing_id);
create index iso_callouts_match on public.iso_callouts (org_id, project_id, kind, mark);
create index iso_callouts_heat on public.iso_callouts (org_id, heat_no) where heat_no is not null;
alter table public.iso_callouts enable row level security;
create policy "iso callouts readable" on public.iso_callouts for select to authenticated using (private.iso_read(org_id, project_id));
grant select on public.iso_callouts to authenticated;

-- Replace a drawing's register in one step (called right after the drawing is saved).
create function public.save_iso_register(p_drawing uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare d public.iso_drawings; n int;
begin
  select * into d from public.iso_drawings where id = p_drawing;
  if d.id is null then raise exception 'drawing not found' using errcode = '22023'; end if;
  if not private.iso_write(d.org_id, d.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'bad register' using errcode = '22023'; end if;
  delete from public.iso_callouts where drawing_id = d.id;
  insert into public.iso_callouts (org_id, project_id, drawing_id, line_number, sheet, kind, mark, heat_no, size, joint, field, location,
    stencil, weld_date, nde, result, description, rating, bolts, torque_spec, torque, wrench, done_by, remark, complete)
  select d.org_id, d.project_id, d.id, d.line_number, coalesce((r->>'sheet')::int, 1), r->>'kind', left(btrim(r->>'mark'), 60),
    nullif(left(btrim(coalesce(r->>'heat_no', '')), 80), ''), nullif(r->>'size', ''), nullif(r->>'joint', ''), coalesce((r->>'field')::boolean, false),
    nullif(r->>'location', ''), nullif(r->>'stencil', ''), nullif(r->>'weld_date', ''), nullif(r->>'nde', ''), nullif(r->>'result', ''),
    nullif(r->>'description', ''), nullif(r->>'rating', ''), nullif(r->>'bolts', ''), nullif(r->>'torque_spec', ''), nullif(r->>'torque', ''),
    nullif(r->>'wrench', ''), nullif(r->>'done_by', ''), nullif(r->>'remark', ''), coalesce((r->>'complete')::boolean, false)
  from jsonb_array_elements(p_rows) r
  where r->>'kind' in ('weld', 'material', 'flange') and coalesce(btrim(r->>'mark'), '') <> '';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.save_iso_register(uuid, jsonb) from public, anon;
grant execute on function public.save_iso_register(uuid, jsonb) to authenticated;
