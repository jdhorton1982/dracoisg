// Company-wide views of three things that otherwise live inside one project at a
// time: the schedule, the document register and the submittal log. A manager
// running several jobs sees what is late or waiting across all of them, and goes
// from any row to that project's own screen to work on it. Read-only here: the
// project screens stay the one place records are changed. Only projects the
// person can see are counted (the database's project access rules decide).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { fdate, isLate, logDef, type PmRecord } from '../lib/pm';
import { DOC_STATUS, DOC_TYPES, STATUS_LABEL } from '../lib/docs';
import { Kpi, Status } from '../components/PmParts';

interface Proj { id: string; number: string | null; name: string; phase: string }
const DAY = 864e5;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Today by this computer's calendar: "late" is about dates on a schedule, not instants. */
export const todayLocal = () => ymd(new Date());
export const plusDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return ymd(x); };
const nd = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
export const daysBetween = (a: string, b: string) => Math.round((+new Date(`${b}T12:00:00`) - +new Date(`${a}T12:00:00`)) / DAY);
const projLabel = (p: Proj | undefined) => (p ? `${p.number ? `${p.number} ` : ''}${p.name}` : 'Company');
const title = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

async function loadProjects(orgId: string) {
  const { data } = await supabase.from('projects').select('id,number,name,phase').eq('org_id', orgId).order('number', { ascending: false });
  return (data as Proj[]) ?? [];
}

function Frame({ heading, sub, children }: { heading: string; sub: string; children: ReactNode }) {
  return (
    <div className="pm">
      <header className="pm-head"><div><Link className="pm-crumb" to="..">Projects</Link><h1>{heading}</h1><span className="small muted">{sub}</span></div></header>
      {children}
    </div>
  );
}
function ProjectPick({ projects, value, onChange, only }: { projects: Proj[]; value: string; onChange: (v: string) => void; only?: Set<string> }) {
  const list = only ? projects.filter((p) => only.has(p.id)) : projects;
  return (
    <select aria-label="Project" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All projects</option>
      {list.map((p) => <option key={p.id} value={p.id}>{projLabel(p)}</option>)}
    </select>
  );
}

// ------------------------------------------------------------- scheduling
export interface Act {
  id: string; project_id: string; code: string; name: string; start_on: string; finish_on: string;
  baseline_finish: string | null; pct_complete: number; milestone: boolean; responsible: string | null;
}
export type ActState = 'done' | 'late' | 'active' | 'soon' | 'later';
/** Where an activity stands today. Late: its finish date has passed and it is not complete.
 *  A start date that has passed with nothing done yet is late too: that is slipping, not "in progress". */
export function actState(a: Pick<Act, 'start_on' | 'finish_on' | 'pct_complete'>, today: string): ActState {
  if (Number(a.pct_complete) >= 100) return 'done';
  if (a.finish_on < today) return 'late';
  if (a.start_on <= today) return Number(a.pct_complete) > 0 || a.start_on === today ? 'active' : 'late';
  return a.start_on <= plusDays(today, 14) ? 'soon' : 'later';
}
/** A job's schedule in one line. Percent complete is weighted by each activity's length, so one long
 *  activity at 10% is not hidden by five short finished ones. */
export function scheduleSummary(acts: Act[], today: string) {
  const work = acts.filter((a) => !a.milestone);
  const len = (a: Act) => daysBetween(a.start_on, a.finish_on) + 1;
  const total = work.reduce((s, a) => s + len(a), 0);
  const done = work.reduce((s, a) => s + len(a) * Math.min(100, Number(a.pct_complete) || 0) / 100, 0);
  const finish = acts.reduce((m, a) => (a.finish_on > m ? a.finish_on : m), '');
  const baseline = acts.reduce((m, a) => (a.baseline_finish && a.baseline_finish > m ? a.baseline_finish : m), '');
  return { count: acts.length, pct: total ? Math.round((done / total) * 100) : 0, finish,
    late: acts.filter((a) => actState(a, today) === 'late').length,
    slip: baseline && finish ? daysBetween(baseline, finish) : null };
}

export function CompanySchedule({ orgId, orgName }: { orgId: string; orgName: string }) {
  const [d, setD] = useState<{ projects: Proj[]; acts: Act[] } | null>(null);
  const [view, setView] = useState<'late' | 'now' | 'soon' | 'milestones'>('late');
  const [pid, setPid] = useState('');
  useEffect(() => {
    (async () => {
      const [projects, a] = await Promise.all([loadProjects(orgId),
        supabase.from('schedule_activities').select('id,project_id,code,name,start_on,finish_on,baseline_finish,pct_complete,milestone,responsible').eq('org_id', orgId).order('start_on')]);
      setD({ projects, acts: (a.data as Act[]) ?? [] });
    })();
  }, [orgId]);
  const today = todayLocal();
  const byProj = useMemo(() => new Map((d?.projects ?? []).map((p) => [p.id, p])), [d]);
  const withSched = useMemo(() => new Set((d?.acts ?? []).map((a) => a.project_id)), [d]);
  if (!d) return <div className="pm muted">Loading…</div>;

  const acts = d.acts.filter((a) => !pid || a.project_id === pid);
  const st = (a: Act) => actState(a, today);
  const late = acts.filter((a) => st(a) === 'late'), now = acts.filter((a) => st(a) === 'active'), soon = acts.filter((a) => st(a) === 'soon');
  const miles = acts.filter((a) => a.milestone && st(a) !== 'done' && a.finish_on <= plusDays(today, 30));
  const shown = (view === 'late' ? late : view === 'now' ? now : view === 'soon' ? soon : miles)
    .slice().sort((a, b) => (view === 'soon' ? a.start_on.localeCompare(b.start_on) : a.finish_on.localeCompare(b.finish_on)));
  const jobs = d.projects.filter((p) => withSched.has(p.id) && (!pid || p.id === pid))
    .map((p) => ({ p, s: scheduleSummary(d.acts.filter((a) => a.project_id === p.id), today) }))
    .sort((a, b) => b.s.late - a.s.late || a.s.finish.localeCompare(b.s.finish));
  const when = (a: Act) => {
    const s = st(a);
    if (s === 'late') return a.finish_on < today ? `${nd(daysBetween(a.finish_on, today))} past finish` : `Should have started ${fdate(a.start_on)}`;
    if (s === 'soon') { const n = daysBetween(today, a.start_on); return n === 1 ? 'Starts tomorrow' : `Starts in ${nd(n)}`; }
    if (a.milestone) { const n = daysBetween(today, a.finish_on); return n === 0 ? 'Today' : n < 0 ? `${nd(-n)} ago` : `In ${nd(n)}`; }
    const n = daysBetween(today, a.finish_on); return n === 0 ? 'Due today' : `${nd(n)} left`;
  };

  return (
    <Frame heading="Scheduling" sub={`${orgName} · every job's schedule in one place`}>
      <div className="kpis">
        <Kpi label="Jobs with a schedule" value={String(jobs.length)} sub={`${acts.length} activities`} />
        <Kpi label="Late" value={String(late.length)} sub="Past finish, or not started on time" warn={late.length > 0} />
        <Kpi label="In progress" value={String(now.length)} sub="Under way today" />
        <Kpi label="Starting in 2 weeks" value={String(soon.length)} sub={`Through ${fdate(plusDays(today, 14))}`} />
        <Kpi label="Milestones in 30 days" value={String(miles.length)} sub={miles.some((m) => m.finish_on < today) ? 'Some are already past' : 'Coming up'} warn={miles.some((m) => m.finish_on < today)} />
      </div>
      <div className="pm-toolbar">
        <div className="seg">
          {([['late', `Late (${late.length})`], ['now', `In progress (${now.length})`], ['soon', `Next 2 weeks (${soon.length})`], ['milestones', `Milestones (${miles.length})`]] as const).map(([k, l]) =>
            <button key={k} aria-selected={view === k} onClick={() => setView(k)}>{l}</button>)}
        </div>
        <ProjectPick projects={d.projects} value={pid} onChange={setPid} only={withSched} />
      </div>
      <div className="pm-table card"><table>
        <thead><tr><th>Project</th><th>ID</th><th>Activity</th><th>Start</th><th>Finish</th><th className="num">Done</th><th>Standing</th><th>Responsible</th></tr></thead>
        <tbody>{shown.slice(0, 300).map((a) => (
          <tr key={a.id} className={st(a) === 'late' ? 'late' : ''}>
            <td><Link to={`../${a.project_id}/schedule`}>{projLabel(byProj.get(a.project_id))}</Link></td>
            <td className="mono">{a.code}</td><td>{a.milestone ? '◆ ' : ''}{a.name}</td>
            <td>{fdate(a.start_on)}</td><td>{fdate(a.finish_on)}</td><td className="num">{Math.round(Number(a.pct_complete))}%</td>
            <td>{st(a) === 'late' ? <b className="warn-text">{when(a)}</b> : when(a)}</td><td>{a.responsible ?? ''}</td>
          </tr>))}
          {!shown.length && <tr><td colSpan={8} className="muted">{!d.acts.length ? 'No job has a schedule yet. Open a project and build one under Schedule.'
            : view === 'late' ? 'Nothing is late.' : view === 'now' ? 'Nothing is under way today.' : view === 'soon' ? 'Nothing starts in the next two weeks.' : 'No milestones in the next 30 days.'}</td></tr>}
        </tbody></table></div>

      {jobs.length > 0 && <>
        <h3 className="cv-h">By job</h3>
        <div className="pm-table card"><table>
          <thead><tr><th>Project</th><th className="num">Activities</th><th>Progress</th><th className="num">Late</th><th>Finish</th><th>Against baseline</th></tr></thead>
          <tbody>{jobs.map(({ p, s }) => (
            <tr key={p.id}>
              <td><Link to={`../${p.id}/schedule`}><strong>{projLabel(p)}</strong></Link><div className="small muted">{p.phase}</div></td>
              <td className="num">{s.count}</td>
              <td><div className="cv-bar" role="img" aria-label={`${s.pct}% complete`}><span style={{ width: `${s.pct}%` }} /></div><span className="small muted">{s.pct}%</span></td>
              <td className="num">{s.late ? <b className="warn-text">{s.late}</b> : ''}</td>
              <td>{fdate(s.finish)}</td>
              <td>{s.slip === null ? <span className="muted">No baseline</span> : s.slip > 0 ? <b className="warn-text">{nd(s.slip)} behind</b> : s.slip < 0 ? `${nd(-s.slip)} ahead` : 'On baseline'}</td>
            </tr>))}</tbody></table></div>
      </>}
    </Frame>
  );
}

// -------------------------------------------------------- document control
interface DocRow { id: string; project_id: string | null; doc_number: string | null; title: string; doc_type: string; status: string; discipline: string | null; updated_at: string; current_revision_id: string | null }
interface RevRow { id: string; document_id: string; revision: string; uploaded_at: string }

export function CompanyDocuments({ orgId, orgName }: { orgId: string; orgName: string }) {
  const [d, setD] = useState<{ projects: Proj[]; docs: DocRow[]; revs: RevRow[] } | null>(null);
  const [q, setQ] = useState(''); const [pid, setPid] = useState(''); const [type, setType] = useState(''); const [status, setStatus] = useState('');
  useEffect(() => {
    (async () => {
      const [projects, docs, revs] = await Promise.all([loadProjects(orgId),
        supabase.from('documents').select('id,project_id,doc_number,title,doc_type,status,discipline,updated_at,current_revision_id').eq('org_id', orgId).order('updated_at', { ascending: false }).limit(2000),
        supabase.from('document_revisions').select('id,document_id,revision,uploaded_at').eq('org_id', orgId).limit(5000)]);
      setD({ projects, docs: (docs.data as DocRow[]) ?? [], revs: (revs.data as RevRow[]) ?? [] });
    })();
  }, [orgId]);
  const byProj = useMemo(() => new Map((d?.projects ?? []).map((p) => [p.id, p])), [d]);
  const rev = useMemo(() => new Map((d?.revs ?? []).map((r) => [r.id, r])), [d]);
  const revCount = useMemo(() => { const m = new Map<string, number>(); for (const r of d?.revs ?? []) m.set(r.document_id, (m.get(r.document_id) ?? 0) + 1); return m; }, [d]);
  if (!d) return <div className="pm muted">Loading…</div>;

  const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
  const live = d.docs.filter((x) => !['superseded', 'void'].includes(x.status));
  const count = (s: string) => live.filter((x) => x.status === s).length;
  const recent = d.revs.filter((r) => r.uploaded_at >= weekAgo).length;
  const t = q.trim().toLowerCase();
  const shown = d.docs.filter((x) => (!pid || x.project_id === pid) && (!type || x.doc_type === type) && (!status || x.status === status)
    && (!t || `${x.doc_number ?? ''} ${x.title} ${x.discipline ?? ''}`.toLowerCase().includes(t)));
  const used = new Set(d.docs.map((x) => x.project_id).filter(Boolean) as string[]);

  return (
    <Frame heading="Document Control" sub={`${orgName} · every project's register in one place`}>
      <div className="kpis">
        <Kpi label="Documents" value={String(live.length)} sub={`Across ${used.size} project${used.size === 1 ? '' : 's'}`} />
        <Kpi label="In review" value={String(count('in_review'))} sub="Waiting on a reviewer" warn={count('in_review') > 0} />
        <Kpi label="Drafts" value={String(count('draft'))} sub="Not sent for review yet" />
        <Kpi label="Issued for construction" value={String(count('issued'))} sub={`${count('approved')} approved, not yet issued`} />
        <Kpi label="Revisions this week" value={String(recent)} sub="Uploaded in the last 7 days" />
      </div>
      <div className="pm-toolbar">
        <input type="search" placeholder="Search number or title…" aria-label="Search documents" value={q} onChange={(e) => setQ(e.target.value)} />
        <ProjectPick projects={d.projects} value={pid} onChange={setPid} only={used} />
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{DOC_TYPES.map((x) => <option key={x} value={x}>{title(x)}</option>)}</select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{DOC_STATUS.map((x) => <option key={x} value={x}>{STATUS_LABEL[x] ?? title(x)}</option>)}</select>
        <span className="small muted">{shown.length} of {d.docs.length}</span>
      </div>
      <div className="pm-table card"><table>
        <thead><tr><th>Project</th><th>Number</th><th>Title</th><th>Type</th><th>Rev</th><th>Status</th><th>Last revised</th></tr></thead>
        <tbody>{shown.slice(0, 400).map((x) => {
          const r = x.current_revision_id ? rev.get(x.current_revision_id) : undefined;
          const n = revCount.get(x.id) ?? 0;
          return (
            <tr key={x.id}>
              <td>{x.project_id ? <Link to={`../${x.project_id}/documents`}>{projLabel(byProj.get(x.project_id))}</Link> : <span className="muted">Company</span>}</td>
              <td className="mono">{x.doc_number ?? '—'}</td>
              <td>{x.project_id ? <Link to={`../${x.project_id}/documents?open=${x.id}`}>{x.title}</Link> : x.title}</td>
              <td>{title(x.doc_type)}</td>
              <td className="mono">{r?.revision ?? '—'}{n > 1 && <span className="small muted"> · {n} revs</span>}</td>
              <td><span className={`cv-doc cv-doc--${x.status}`}>{STATUS_LABEL[x.status] ?? title(x.status)}</span></td>
              <td>{fdate((r?.uploaded_at ?? x.updated_at).slice(0, 10))}</td>
            </tr>);
        })}
          {!shown.length && <tr><td colSpan={7} className="muted">{d.docs.length ? 'No documents match.' : 'No documents yet. Open a project and add them under Documents.'}</td></tr>}
        </tbody></table></div>
      {shown.length > 400 && <p className="small muted">Showing the 400 most recently changed. Narrow the search to see the rest.</p>}
    </Frame>
  );
}

// -------------------------------------------------------------- submittals
type SubRec = Pick<PmRecord, 'id' | 'project_id' | 'kind' | 'number' | 'rev' | 'title' | 'status' | 'due_on' | 'ball_in_court' | 'data' | 'record_date'>;

export function CompanySubmittals({ orgId, orgName }: { orgId: string; orgName: string }) {
  const def = logDef('submittal')!;
  const [d, setD] = useState<{ projects: Proj[]; recs: SubRec[] } | null>(null);
  const [view, setView] = useState<'late' | 'open' | 'all'>('open');
  const [q, setQ] = useState(''); const [pid, setPid] = useState(''); const [court, setCourt] = useState('');
  useEffect(() => {
    (async () => {
      const [projects, r] = await Promise.all([loadProjects(orgId),
        supabase.from('pm_records').select('id,project_id,kind,number,rev,title,status,due_on,ball_in_court,data,record_date').eq('org_id', orgId).eq('kind', 'submittal').limit(5000)]);
      setD({ projects, recs: (r.data as SubRec[]) ?? [] });
    })();
  }, [orgId]);
  const byProj = useMemo(() => new Map((d?.projects ?? []).map((p) => [p.id, p])), [d]);
  if (!d) return <div className="pm muted">Loading…</div>;

  const today = todayLocal();
  const late = (r: SubRec) => isLate(def, r as PmRecord);
  const open = (r: SubRec) => def.open.includes(r.status);
  const scoped = d.recs.filter((r) => !pid || r.project_id === pid);
  const nOpen = scoped.filter(open), nLate = scoped.filter(late);
  const week = nOpen.filter((r) => r.due_on && r.due_on >= today && r.due_on <= plusDays(today, 7));
  const resub = scoped.filter((r) => r.status === 'Resubmit' || r.status === 'Rejected');
  const closed = scoped.filter((r) => ['Approved', 'Approved as Noted', 'Closed'].includes(r.status));
  const courts = [...new Set(d.recs.filter(open).map((r) => r.ball_in_court).filter(Boolean) as string[])].sort();
  const t = q.trim().toLowerCase();
  const shown = scoped.filter((r) => (view === 'all' || (view === 'late' ? late(r) : open(r))) && (!court || r.ball_in_court === court)
    && (!t || `${r.number} ${r.title ?? ''} ${r.data?.spec ?? ''}`.toLowerCase().includes(t)))
    .sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') || a.number.localeCompare(b.number, undefined, { numeric: true }));
  const used = new Set(d.recs.map((r) => r.project_id));

  return (
    <Frame heading="Submittals" sub={`${orgName} · every project's submittal log in one place`}>
      <div className="kpis">
        <Kpi label="Open" value={String(nOpen.length)} sub={`${scoped.filter((r) => r.status === 'In Review').length} in review`} />
        <Kpi label="Late" value={String(nLate.length)} sub="Open past the date needed" warn={nLate.length > 0} />
        <Kpi label="Due in 7 days" value={String(week.length)} sub={`Through ${fdate(plusDays(today, 7))}`} />
        <Kpi label="To resubmit" value={String(resub.length)} sub="Rejected or returned" warn={resub.length > 0} />
        <Kpi label="Approved or closed" value={String(closed.length)} sub={`${scoped.length} submittals in all`} />
      </div>
      <div className="pm-toolbar">
        <div className="seg">
          {([['open', `Open (${nOpen.length})`], ['late', `Late (${nLate.length})`], ['all', `All (${scoped.length})`]] as const).map(([k, l]) =>
            <button key={k} aria-selected={view === k} onClick={() => setView(k)}>{l}</button>)}
        </div>
        <input type="search" placeholder="Search number, title or spec…" aria-label="Search submittals" value={q} onChange={(e) => setQ(e.target.value)} />
        <ProjectPick projects={d.projects} value={pid} onChange={setPid} only={used} />
        {courts.length > 0 && <select aria-label="Waiting on" value={court} onChange={(e) => setCourt(e.target.value)}><option value="">Waiting on anyone</option>{courts.map((c) => <option key={c}>{c}</option>)}</select>}
      </div>
      <div className="pm-table card"><table>
        <thead><tr><th>Project</th><th>No.</th><th>Spec</th><th>Title</th><th>Status</th><th>Needed by</th><th>Waiting on</th></tr></thead>
        <tbody>{shown.slice(0, 400).map((r) => (
          <tr key={r.id} className={late(r) ? 'late' : ''}>
            <td><Link to={`../${r.project_id}/log/submittal`}>{projLabel(byProj.get(r.project_id))}</Link></td>
            <td className="mono">{r.number}{r.rev && r.rev !== '0' ? ` r${r.rev}` : ''}</td>
            <td className="mono">{r.data?.spec ?? ''}</td>
            <td>{r.title}</td>
            <td><Status s={r.status} late={late(r)} /></td>
            <td>{r.due_on ? <>{fdate(r.due_on)}{late(r) && <div className="small warn-text">{nd(daysBetween(r.due_on, today))} late</div>}</> : <span className="muted">No date</span>}</td>
            <td>{r.ball_in_court ?? ''}</td>
          </tr>))}
          {!shown.length && <tr><td colSpan={7} className="muted">{!d.recs.length ? 'No submittals yet. Open a project and start its submittal log.'
            : view === 'late' ? 'No submittals are late.' : view === 'open' ? 'No open submittals.' : 'No submittals match.'}</td></tr>}
        </tbody></table></div>
    </Frame>
  );
}
