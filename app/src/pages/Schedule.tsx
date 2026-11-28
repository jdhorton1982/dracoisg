import { ScheduleProposals } from './AssistantLists';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, type Project } from '../lib/pm';
import { Kpi, ProjectHeader, canManage, canWrite } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';
import { openPdf } from '../lib/recordPdf';
import { schedulePdf } from '../lib/businessPdf';

export interface Activity {
  id: string; project_id: string; code: string; name: string; wbs: string | null; start_on: string; finish_on: string;
  baseline_start: string | null; baseline_finish: string | null; pct_complete: number; milestone: boolean; predecessors: string[];
  responsible: string | null; notes: string | null; sort: number;
}
const DAY = 864e5;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const days = (a: string, b: string) => Math.round((+new Date(`${b}T12:00:00`) - +new Date(`${a}T12:00:00`)) / DAY);

const FIELDS: Field[] = [
  { key: 'code', label: 'ID', required: true, placeholder: 'A100' },
  { key: 'name', label: 'Activity', required: true },
  { key: 'wbs', label: 'Area / phase', placeholder: 'Foundations' },
  { key: 'start_on', label: 'Start', type: 'date', required: true },
  { key: 'finish_on', label: 'Finish', type: 'date', required: true },
  { key: 'pct_complete', label: '% complete', type: 'pct' },
  { key: 'predecessors', label: 'Predecessors', help: 'IDs of activities that must finish first, comma separated', render: (r) => (r.predecessors as string[] | undefined)?.join(', ') || '—' },
  { key: 'milestone', label: 'Milestone', type: 'check', table: false },
  { key: 'responsible', label: 'Responsible', table: false },
  { key: 'sort', label: 'Order', type: 'number', table: false },
  { key: 'notes', label: 'Notes', type: 'textarea', table: false },
];

/** Logic problems: an activity starting before a predecessor finishes, or naming one that isn't there. */
function logicIssues(acts: Activity[]) {
  const by = new Map(acts.map((a) => [a.code, a]));
  const out: { code: string; msg: string }[] = [];
  for (const a of acts) for (const pc of a.predecessors) {
    const pr = by.get(pc);
    if (!pr) out.push({ code: a.code, msg: `${a.code} follows ${pc}, which isn't in the schedule` });
    else if (a.start_on <= pr.finish_on && !a.milestone) out.push({ code: a.code, msg: `${a.code} starts ${fdate(a.start_on)} before ${pc} finishes ${fdate(pr.finish_on)}` });
  }
  return out;
}

/** The job's schedule: activities, logic, % complete, baseline, and a bar chart. */
export function SchedulePage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const [acts, setActs] = useState<Activity[] | null>(null);
  const [edit, setEdit] = useState<Row | null>(null);
  const [view, setView] = useState<'gantt' | 'list' | 'lookahead'>('gantt');
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const write = canWrite(myRole), mgr = canManage(myRole);
  const load = useCallback(async () => {
    const { data } = await supabase.from('schedule_activities').select('*').eq('project_id', p.id).order('sort').order('start_on');
    setActs((data ?? []) as Activity[]);
  }, [p.id]);
  useEffect(() => { load(); }, [load]);
  const list = acts ?? [];
  const issues = useMemo(() => logicIssues(list), [list]);
  const late = list.filter((a) => a.finish_on < today() && a.pct_complete < 100);
  const slipped = list.filter((a) => a.baseline_finish && a.finish_on > a.baseline_finish);
  const span = list.length ? { s: list.reduce((m, a) => (a.start_on < m ? a.start_on : m), list[0]!.start_on), f: list.reduce((m, a) => (a.finish_on > m ? a.finish_on : m), list[0]!.finish_on) } : null;
  const totalDays = list.reduce((t, a) => t + Math.max(1, days(a.start_on, a.finish_on) + 1), 0);
  const earned = list.reduce((t, a) => t + Math.max(1, days(a.start_on, a.finish_on) + 1) * a.pct_complete / 100, 0);
  const shown = view === 'lookahead' ? list.filter((a) => a.start_on <= addDays(today(), 21) && a.finish_on >= addDays(today(), -7) && a.pct_complete < 100) : list;

  async function save(r: Row) {
    const { id, ...rest } = r;
    const pred = String(Array.isArray(rest.predecessors) ? rest.predecessors.join(',') : rest.predecessors ?? '').split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
    const row: Record<string, unknown> = { ...rest, predecessors: pred, pct_complete: Number(rest.pct_complete) || 0, milestone: !!rest.milestone, sort: Number(rest.sort) || 0 };
    if (row.milestone) row.finish_on = row.start_on;
    const res = id ? await supabase.from('schedule_activities').update(row).eq('id', id) : await supabase.from('schedule_activities').insert({ ...row, org_id: p.org_id, project_id: p.id });
    if (res.error) return errorText(res.error);
    setEdit(null); await load(); return null;
  }
  async function baseline() {
    if (!confirm('Save the current dates as the baseline? Later slips are measured against it.')) return;
    const res = await Promise.all(list.map((a) => supabase.from('schedule_activities').update({ baseline_start: a.start_on, baseline_finish: a.finish_on }).eq('id', a.id)));
    const e = res.find((x) => x.error); setErr(e ? errorText(e.error!) : ''); setMsg(e ? '' : `Baseline saved for ${list.length} activities.`); await load();
  }
  async function pdf() { try { const o = await schedulePdf(p, shown); openPdf(o.bytes, o.fileName); } catch (e) { setErr(String(e)); } }
  const next = () => { const n = list.reduce((m, a) => Math.max(m, parseInt(a.code.replace(/\D/g, ''), 10) || 0), 0); return `A${(Math.floor(n / 10) + 1) * 10}`; };
  const last = list[list.length - 1];

  return (
    <div className="pm">
      <ProjectHeader p={p} title="Schedule">
        <button className="btn" disabled={!list.length} onClick={pdf}>PDF</button>
        {mgr && list.length > 0 && <button className="btn" onClick={baseline}>Set baseline</button>}
        {write && <button className="btn primary" onClick={() => setEdit({ code: next(), start_on: last ? addDays(last.finish_on, 1) : p.ntp_on ?? today(), finish_on: last ? addDays(last.finish_on, 5) : addDays(p.ntp_on ?? today(), 4),
          pct_complete: 0, predecessors: last ? [last.code] : [], sort: (list.length + 1) * 10 })}>Add activity</button>}
      </ProjectHeader>
      {(msg || err) && <p className={err ? 'error' : 'info'}>{err || msg}</p>}
      <ScheduleProposals p={p} existing={list} canWrite={write} onAdded={(m) => { setMsg(m); load(); }} />
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Activities" value={String(list.length)} sub={span ? `${fdate(span.s)} to ${fdate(span.f)}` : 'None yet'} />
        <Kpi label="Complete" value={totalDays ? `${Math.round((earned / totalDays) * 100)}%` : '—'} sub="Weighted by duration" />
        <Kpi label="Behind" value={String(late.length)} sub="Past finish, not complete" warn={late.length > 0} />
        <Kpi label="Slipped from baseline" value={String(slipped.length)} warn={slipped.length > 0} sub={list.some((a) => a.baseline_finish) ? undefined : 'No baseline set'} />
        {p.substantial_on && <Kpi label="Substantial completion" value={fdate(p.substantial_on)} sub={span && span.f > p.substantial_on ? `Schedule finishes ${days(p.substantial_on, span.f)} days late` : 'Schedule finishes on time'} warn={!!span && span.f > p.substantial_on} />}
      </div>
      {issues.length > 0 && <div className="card" style={{ marginBottom: 12 }}><b>Logic to check</b><ul className="small" style={{ margin: '6px 0 0' }}>{issues.slice(0, 8).map((x, i) => <li key={i}>{x.msg}</li>)}</ul></div>}
      <div className="reg-tabs">
        {([['gantt', 'Bar chart'], ['list', 'List'], ['lookahead', '3-week look-ahead']] as const).map(([k, l]) => <button key={k} className={`btn sm${view === k ? ' primary' : ''}`} onClick={() => setView(k)}>{l}</button>)}
      </div>
      {acts === null ? <p className="muted">Loading…</p> : view === 'list' ? (
        <Register rows={list as unknown as Row[]} fields={FIELDS} empty="No activities yet." onOpen={(r) => setEdit(r)}
          rowClass={(r) => (String(r.finish_on) < today() && Number(r.pct_complete) < 100 ? 'late' : '')} />
      ) : !shown.length ? <div className="card"><p style={{ margin: 0 }}>{view === 'lookahead' ? 'Nothing scheduled in the next three weeks.' : 'No activities yet. Add the first one, or paste the contractor’s schedule in activity by activity.'}</p></div>
        : <Gantt acts={shown} onOpen={(a) => setEdit(a as unknown as Row)} substantial={p.substantial_on} />}
      {edit && <Editor title={edit.id ? `Activity ${edit.code}` : 'Add activity'} fields={FIELDS} row={{ ...edit, predecessors: ((edit.predecessors as string[]) ?? []).join(', ') }}
        readOnly={!write} onClose={() => setEdit(null)} onSave={save}
        onDelete={edit.id && mgr ? async () => { const r = await supabase.from('schedule_activities').delete().eq('id', edit.id!); if (r.error) return errorText(r.error); setEdit(null); await load(); return null; } : undefined}
        extra={edit.baseline_finish ? <p className="small muted">Baseline {fdate(String(edit.baseline_start))} to {fdate(String(edit.baseline_finish))}</p> : undefined} />}
    </div>
  );
}

function Gantt({ acts, onOpen, substantial }: { acts: Activity[]; onOpen: (a: Activity) => void; substantial: string | null }) {
  const s = acts.reduce((m, a) => (a.start_on < m ? a.start_on : m), acts[0]!.start_on);
  const f = acts.reduce((m, a) => [a.finish_on, a.baseline_finish ?? ''].reduce((x, y) => (y > x ? y : x), m), acts[0]!.finish_on);
  const t0 = +new Date(`${s}T00:00:00`) - DAY, t1 = +new Date(`${f}T00:00:00`) + 3 * DAY;
  const pct = (d: string, end = false) => ((+new Date(`${d}T00:00:00`) + (end ? DAY : 0) - t0) / (t1 - t0)) * 100;
  const months: { label: string; left: number }[] = [];
  const ml = (d: Date) => `${d.toLocaleDateString(undefined, { month: 'short' })} '${String(d.getFullYear()).slice(2)}`;
  const m = new Date(t0); m.setDate(1); m.setMonth(m.getMonth() + 1);
  if ((+m - t0) / (t1 - t0) > 0.08) months.push({ label: ml(new Date(t0)), left: 0 });
  while (+m < t1) { months.push({ label: ml(m), left: ((+m - t0) / (t1 - t0)) * 100 }); m.setMonth(m.getMonth() + 1); }
  const now = today(); const nowLeft = pct(now);
  return (
    <div className="card gantt">
      <div className="gantt-head"><div className="gantt-label">Activity</div><div className="gantt-track">
        {months.map((x) => <span key={x.label} className="gantt-month" style={{ left: `${x.left}%` }}>{x.label}</span>)}</div></div>
      {acts.map((a) => {
        const late = a.finish_on < now && a.pct_complete < 100;
        return (
          <div key={a.id} className="gantt-row" onClick={() => onOpen(a)}>
            <div className="gantt-label"><span className="mono muted small">{a.code}</span> {a.name}<div className="small muted">{fdate(a.start_on)} – {fdate(a.finish_on)} · {Math.round(a.pct_complete)}%{a.responsible ? ` · ${a.responsible}` : ''}</div></div>
            <div className="gantt-track">
              {months.filter((x) => x.left > 0).map((x) => <span key={x.label} className="gantt-grid" style={{ left: `${x.left}%` }} />)}
              {nowLeft > 0 && nowLeft < 100 && <span className="gantt-today" style={{ left: `${nowLeft}%` }} />}
              {substantial && pct(substantial) < 100 && <span className="gantt-sc" style={{ left: `${pct(substantial)}%` }} title="Substantial completion" />}
              {a.baseline_start && a.baseline_finish && !a.milestone && <span className="gantt-base" style={{ left: `${pct(a.baseline_start)}%`, width: `${pct(a.baseline_finish, true) - pct(a.baseline_start)}%` }} />}
              {a.milestone ? <span className="gantt-ms" style={{ left: `${pct(a.start_on)}%` }} title={a.name} />
                : <span className={`gantt-bar${late ? ' gantt-bar--late' : ''}`} style={{ left: `${pct(a.start_on)}%`, width: `${Math.max(0.6, pct(a.finish_on, true) - pct(a.start_on))}%` }}>
                    <span className="gantt-done" style={{ width: `${a.pct_complete}%` }} /></span>}
            </div>
          </div>);
      })}
      <p className="small muted" style={{ margin: '8px 0 0' }}>Filled part = % complete. Grey outline = baseline. Red = past its finish and not complete. Blue line = today{substantial ? '; dashed line = substantial completion' : ''}.</p>
    </div>
  );
}
