-- Project Auditor (2026-11-28): findings from an audit of a project's records,
-- so the turnover book is complete before the project is handed over.
--
-- Findings come from two places: Draco's own checks (run from the Project
-- Auditor screen) and an AI assistant working through the MCP connector. Both
-- save through save_audit_run(). A finding is keyed by a fingerprint, so running
-- the audit again updates the same finding instead of adding a copy, and a
-- finding Draco's checks no longer raise is cleared on its own.

create table public.audit_runs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  source      text not null check (source in ('check', 'assistant')),
  summary     text check (char_length(summary) <= 2000),
  counts      jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index audit_runs_project on public.audit_runs (project_id, created_at desc);

create table public.audit_findings (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  project_id   uuid not null references public.projects (id) on delete cascade,
  source       text not null check (source in ('check', 'assistant')),
  fingerprint  text not null check (char_length(fingerprint) between 1 and 200),
  severity     text not null check (severity in ('high', 'medium', 'low')),
  area         text not null check (char_length(area) between 1 and 80),
  title        text not null check (char_length(title) between 1 and 200),
  detail       text not null default '' check (char_length(detail) <= 1000),
  module       text check (char_length(module) <= 60),
  tab          text check (char_length(tab) <= 60),
  record_id    uuid,
  status       text not null default 'open' check (status in ('open', 'cleared', 'accepted')),
  note         text check (char_length(note) <= 500),
  found_at     timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  closed_by    uuid references auth.users (id) on delete set null,
  closed_at    timestamptz,
  unique (project_id, fingerprint)
);
create index audit_findings_project on public.audit_findings (project_id, status, severity);

alter table public.audit_runs enable row level security;
alter table public.audit_findings enable row level security;
create policy audit_runs_select on public.audit_runs for select to authenticated using (private.can_read_project(project_id));
create policy audit_findings_select on public.audit_findings for select to authenticated using (private.can_read_project(project_id));
revoke all on public.audit_runs, public.audit_findings from anon, authenticated;
grant select on public.audit_runs, public.audit_findings to authenticated;

-- Save one audit. p_findings: [{fingerprint, severity, area, title, detail, module, tab, record_id}].
create function public.save_audit_run(p_project uuid, p_source text, p_summary text, p_findings jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_run uuid; f jsonb; v_n integer := 0; v_new integer := 0; v_cleared integer := 0; v_fp text; v_was text; v_start timestamptz := now();
begin
  if not private.can_write_project(p_project) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_source not in ('check', 'assistant') then raise exception 'bad source' using errcode = '22023'; end if;
  if jsonb_typeof(p_findings) <> 'array' or jsonb_array_length(p_findings) > 2000 then
    raise exception 'findings must be a list of at most 2000' using errcode = '22023';
  end if;
  select org_id into v_org from public.projects where id = p_project;
  for f in select * from jsonb_array_elements(p_findings) loop
    v_fp := left(coalesce(nullif(btrim(f ->> 'fingerprint'), ''), md5((f ->> 'area') || '|' || (f ->> 'title') || '|' || coalesce(f ->> 'detail', ''))), 200);
    if p_source = 'assistant' and v_fp not like 'ai:%' then v_fp := left('ai:' || v_fp, 200); end if;
    if coalesce(f ->> 'severity', '') not in ('high', 'medium', 'low') or btrim(coalesce(f ->> 'title', '')) = '' or btrim(coalesce(f ->> 'area', '')) = '' then
      raise exception 'each finding needs an area, a title and a severity of high, medium or low' using errcode = '22023';
    end if;
    select status into v_was from public.audit_findings where project_id = p_project and fingerprint = v_fp;
    if not found then v_new := v_new + 1; end if;
    insert into public.audit_findings (org_id, project_id, source, fingerprint, severity, area, title, detail, module, tab, record_id)
    values (v_org, p_project, p_source, v_fp, f ->> 'severity', left(btrim(f ->> 'area'), 80), left(btrim(f ->> 'title'), 200), left(coalesce(f ->> 'detail', ''), 1000),
            nullif(left(f ->> 'module', 60), ''), nullif(left(f ->> 'tab', 60), ''),
            case when (f ->> 'record_id') ~* '^[0-9a-f-]{36}$' then (f ->> 'record_id')::uuid end)
    on conflict (project_id, fingerprint) do update set severity = excluded.severity, area = excluded.area, title = excluded.title, detail = excluded.detail,
      module = excluded.module, tab = excluded.tab, record_id = excluded.record_id, last_seen_at = now(),
      -- back again after it was cleared: open it; one a person accepted stays accepted
      status = case when public.audit_findings.status = 'cleared' then 'open' else public.audit_findings.status end,
      closed_at = case when public.audit_findings.status = 'cleared' then null else public.audit_findings.closed_at end,
      closed_by = case when public.audit_findings.status = 'cleared' then null else public.audit_findings.closed_by end;
    v_n := v_n + 1;
  end loop;
  -- Draco's checks look at everything each time, so one they no longer raise has been dealt with.
  if p_source = 'check' then
    update public.audit_findings set status = 'cleared', closed_at = now(), closed_by = null
     where project_id = p_project and source = 'check' and status = 'open' and last_seen_at < v_start;
    get diagnostics v_cleared = row_count;
  end if;
  insert into public.audit_runs (org_id, project_id, source, summary, counts)
  values (v_org, p_project, p_source, left(p_summary, 2000), jsonb_build_object('findings', v_n, 'new', v_new, 'cleared', v_cleared))
  returning id into v_run;
  perform private.audit(v_org, 'audit.run', 'project', p_project::text, jsonb_build_object('source', p_source, 'findings', v_n, 'new', v_new, 'cleared', v_cleared));
  return v_run;
end $$;

-- A person closes a finding (accepted as is, with a reason) or opens it again.
create function public.set_audit_finding(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.audit_findings;
begin
  select * into v from public.audit_findings where id = p_id;
  if not found or not private.can_write_project(v.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('open', 'accepted', 'cleared') then raise exception 'bad status' using errcode = '22023'; end if;
  if p_status = 'accepted' and btrim(coalesce(p_note, '')) = '' then raise exception 'say why this is accepted as it is' using errcode = '22023'; end if;
  update public.audit_findings set status = p_status, note = nullif(left(btrim(coalesce(p_note, '')), 500), ''),
    closed_at = case when p_status = 'open' then null else now() end, closed_by = case when p_status = 'open' then null else auth.uid() end
   where id = p_id;
  perform private.audit(v.org_id, 'audit.finding_' || p_status, 'audit_finding', p_id::text, jsonb_build_object('title', v.title));
end $$;

revoke all on function public.save_audit_run(uuid, text, text, jsonb), public.set_audit_finding(uuid, text, text) from public, anon;
grant execute on function public.save_audit_run(uuid, text, text, jsonb), public.set_audit_finding(uuid, text, text) to authenticated;

update public.modules set status = 'live',
  description = 'Audits a project''s records for gaps before turnover: materials, welds, reader sheets, equipment, documents, forms and open items.'
 where key = 'weld_audit';
