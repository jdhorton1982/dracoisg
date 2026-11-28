import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, type OrgRole } from '../lib/supabase';
import { QC_MODULES, recordTitle, type QcConfig, type QcRecord } from '../lib/qc';
import { isOpenItem, outcome, finalResult } from '../lib/qcStatus';
import { asPhotos } from '../lib/photos';
import { loadRollup, shiftDay, summarize, today, type Rollup } from '../lib/rollup';
import { isManagerRole } from '../pages/Rollup';

interface Proj { id: string; name: string; number: string | null }
interface FormRow { id: string; project_id: string | null; template_name: string; number: string; status: string; result: string | null; module_key: string | null; updated_at: string }
interface Row extends QcRecord { cfg?: QcConfig }

const WEEK = 7 * 864e5;
const ago = (iso: string) => { const d = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };

/** The QC half of the company dashboard: what the QC records say across every project, and the daily roll-up. */
export function QcDashboard({ orgId, role, me }: { orgId: string; role: OrgRole | null | undefined; me: string }) {
  const manager = isManagerRole(role);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [forms, setForms] = useState<FormRow[]>([]);
  const [projects, setProjects] = useState<Map<string, Proj>>(new Map());
  const [todayR, setTodayR] = useState<Rollup | null>(null); const [yest, setYest] = useState<Rollup | null>(null);
  const [capped, setCapped] = useState(false);

  useEffect(() => {
    let on = true;
    (async () => {
      const [q, f, p] = await Promise.all([
        supabase.from('qc_records').select('id,org_id,project_id,module,tab,data,parent_id,created_by,updated_by,created_at,updated_at').eq('org_id', orgId).order('updated_at', { ascending: false }).limit(20000),
        supabase.from('form_records').select('id,project_id,template_name,number,status,result,module_key,updated_at').eq('org_id', orgId).neq('status', 'void').limit(5000),
        supabase.from('projects').select('id,name,number').eq('org_id', orgId),
      ]);
      const recs = (q.data ?? []) as Row[];
      const mods = [...new Set(recs.map((r) => r.module))];
      const cfgs = new Map(await Promise.all(mods.filter((m) => QC_MODULES[m]).map(async (m) => [m, await QC_MODULES[m]!.load()] as const)));
      recs.forEach((r) => { r.cfg = cfgs.get(r.module); });
      if (!on) return;
      setRows(recs); setCapped(recs.length >= 20000); setForms((f.data ?? []) as FormRow[]);
      setProjects(new Map(((p.data ?? []) as Proj[]).map((x) => [x.id, x])));
    })();
    loadRollup(orgId, today()).then((x) => on && setTodayR(x));
    loadRollup(orgId, shiftDay(today(), -1)).then((x) => on && setYest(x));
    return () => { on = false; };
  }, [orgId]);

  const st = useMemo(() => {
    const rs = rows ?? [];
    const now = Date.now();
    const tabOf = (r: Row) => r.cfg?.MODULE_CONFIG[r.tab];
    const fails = rs.filter((r) => outcome(tabOf(r), r) === 'fail');
    const pend = rs.filter((r) => outcome(tabOf(r), r) === 'pending');
    const open = rs.filter(isOpenItem);
    const week = rs.filter((r) => now - new Date(r.created_at).getTime() < WEEK);
    const photosWeek = rs.reduce((n, r) => n + asPhotos(r.data._photos).filter((p) => p.taken_at && now - new Date(p.taken_at).getTime() < WEEK).length, 0);
    const formsWaiting = forms.filter((f) => f.status === 'draft' || f.status === 'submitted');
    const formsFailed = forms.filter((f) => f.result === 'fail');
    // Tested items with a result: pass rate where it means something (welds, tests, inspections)
    const judged = rs.filter((r) => { const o = outcome(tabOf(r), r); return o === 'pass' || o === 'fail'; });
    const passRate = judged.length ? Math.round((judged.filter((r) => outcome(tabOf(r), r) === 'pass').length / judged.length) * 100) : null;
    const byModule = [...new Set(rs.map((r) => r.module))].map((m) => {
      const mr = rs.filter((r) => r.module === m);
      const j = mr.filter((r) => { const o = outcome(tabOf(r), r); return o === 'pass' || o === 'fail'; });
      return { m, name: QC_MODULES[m]?.name ?? m, total: mr.length, week: mr.filter((r) => now - new Date(r.created_at).getTime() < WEEK).length,
        fails: mr.filter((r) => outcome(tabOf(r), r) === 'fail').length, pend: mr.filter((r) => outcome(tabOf(r), r) === 'pending').length,
        open: mr.filter(isOpenItem).length, rate: j.length ? Math.round((j.filter((r) => outcome(tabOf(r), r) === 'pass').length / j.length) * 100) : null,
        last: mr.reduce((a, r) => (r.updated_at > a ? r.updated_at : a), '') };
    }).sort((a, b) => b.total - a.total);
    const byProject = [...new Set([...rs.map((r) => r.project_id), ...forms.map((f) => f.project_id).filter((x): x is string => !!x)])].map((pid) => {
      const pr = rs.filter((r) => r.project_id === pid);
      return { pid, total: pr.length, week: pr.filter((r) => now - new Date(r.created_at).getTime() < WEEK).length, fails: pr.filter((r) => outcome(tabOf(r), r) === 'fail').length,
        open: pr.filter(isOpenItem).length, forms: formsWaiting.filter((f) => f.project_id === pid).length,
        photos: pr.reduce((n, r) => n + asPhotos(r.data._photos).length, 0) };
    }).sort((a, b) => b.fails + b.open - (a.fails + a.open) || b.total - a.total);
    return { fails, pend, open, week, photosWeek, formsWaiting, formsFailed, passRate, judged: judged.length, byModule, byProject, tabOf };
  }, [rows, forms]);

  const pname = (id: string | null) => { const p = id ? projects.get(id) : null; return p ? `${p.number ? `${p.number} · ` : ''}${p.name}` : '—'; };
  const recLink = (r: Row) => `/org/${orgId}/m/${r.module}?p=${r.project_id}&t=${r.tab}&o=${r.id}`;
  const title = (r: Row) => { const t = st.tabOf(r); return t ? `${t.label} ${recordTitle(t, r)}` : r.tab; };

  if (rows === null) return <section className="card"><h2>Quality control</h2><p className="muted" style={{ margin: 0 }}>Loading QC records…</p></section>;
  if (!rows.length && !forms.length) return (
    <section className="card"><h2>Quality control</h2>
      <p className="muted" style={{ margin: 0 }}>No QC records yet. Open a QC module from the left, pick a project and log the first record; its numbers show up here.</p></section>);

  const t = todayR ? summarize(todayR.items.filter((i) => manager || i.who === me)) : null;
  const yPeople = yest ? [...new Set(yest.items.map((i) => i.who).filter((x): x is string => !!x))] : [];
  const yUnrev = yest ? yPeople.filter((u) => !yest.reviews.some((v) => v.subject_id === u && v.kind === 'admin')) : [];
  const meYest = yest?.items.filter((i) => i.who === me).length ?? 0;
  const meConfirmed = yest?.reviews.some((v) => v.subject_id === me && v.kind === 'self');

  return (<>
    <section className="card stack">
      <div className="row between" style={{ alignItems: 'baseline' }}>
        <h2 style={{ margin: 0 }}>Quality control</h2>
        <span className="small muted">{rows.length} QC records · {forms.length} forms across {st.byProject.length} project{st.byProject.length === 1 ? '' : 's'}{capped ? ' (most recent 20,000)' : ''}</span>
      </div>
      <div className="kpis">
        <div className="dr-kpi"><span>Logged last 7 days</span><b>{st.week.length}</b><em>{st.photosWeek} photo{st.photosWeek === 1 ? '' : 's'}</em></div>
        <div className="dr-kpi"><span>Failed results</span><b className={st.fails.length ? 'warn-text' : ''}>{st.fails.length}</b>{st.pend.length > 0 && <em>{st.pend.length} pending or retest</em>}</div>
        <div className="dr-kpi"><span>Pass rate</span><b>{st.passRate == null ? '—' : `${st.passRate}%`}</b><em>{st.judged} with a result</em></div>
        <div className="dr-kpi"><span>Open NCRs &amp; punch</span><b className={st.open.length ? 'warn-text' : ''}>{st.open.length}</b></div>
        <div className="dr-kpi"><span>Forms to sign off</span><b>{st.formsWaiting.length}</b>{st.formsFailed.length > 0 && <em className="warn-text">{st.formsFailed.length} failed</em>}</div>
      </div>
    </section>

    <div className="dash-row2">
      <section className="card">
        <div className="row between" style={{ alignItems: 'baseline' }}><h2 style={{ margin: 0 }}>Daily roll-up</h2><Link className="small link" to={`/org/${orgId}/rollup`}>Open roll-up</Link></div>
        {t ? <>
          <p className="muted small" style={{ margin: '4px 0 10px' }}>{manager ? 'Everything entered today, across the company' : 'What you have entered today'}</p>
          <div className="roll-mini">
            <div><b>{t.entries}</b><span>entries</span></div><div><b>{t.photos}</b><span>photos</span></div>
            <div><b>{t.signatures}</b><span>signatures</span></div>{manager && <div><b>{t.people}</b><span>people</span></div>}
            <div><b className={t.fails ? 'warn-text' : ''}>{t.fails}</b><span>failed</span></div>
          </div>
          {manager ? (yPeople.length > 0 && <div className={`dr-flag${yUnrev.length ? '' : ' dr-flag--ok'}`}><span className={`dr-flag__dot${yUnrev.length ? ' dr-flag__dot--warning' : ''}`} />
            <span>Yesterday: {yPeople.length} {yPeople.length === 1 ? 'person' : 'people'} entered work{yUnrev.length ? `, ${yUnrev.length} not reviewed yet` : ', all reviewed'}</span>
            <em><Link to={`/org/${orgId}/rollup?d=${shiftDay(today(), -1)}`}>Review</Link></em></div>)
            : (meYest > 0 && !meConfirmed && <div className="dr-flag"><span className="dr-flag__dot dr-flag__dot--warning" />
              <span>You have {meYest} entr{meYest === 1 ? 'y' : 'ies'} from yesterday to confirm</span>
              <em><Link to={`/org/${orgId}/rollup?d=${shiftDay(today(), -1)}`}>Confirm</Link></em></div>)}
        </> : <p className="muted">Loading…</p>}
      </section>

      <section className="card">
        <h2>QC needs attention</h2>
        {!st.fails.length && !st.open.length && !st.formsFailed.length && <p className="muted" style={{ margin: 0 }}>No failed results or open items.</p>}
        {st.fails.slice(0, 6).map((r) => (
          <div key={r.id} className="dr-flag"><span className="dr-flag__dot dr-flag__dot--critical" />
            <span><Link to={recLink(r)}><b>{title(r)}</b></Link> · {finalResult(st.tabOf(r), r)} <span className="muted small">· {pname(r.project_id)} · {ago(r.updated_at)}</span></span></div>))}
        {st.formsFailed.slice(0, 3).map((f) => (
          <div key={f.id} className="dr-flag"><span className="dr-flag__dot dr-flag__dot--critical" />
            <span><Link to={f.project_id ? `/org/${orgId}/projects/${f.project_id}/forms?f=${f.id}` : `/org/${orgId}/forms?f=${f.id}`}><b>{f.template_name} {f.number}</b></Link> · failed <span className="muted small">· {pname(f.project_id)}</span></span></div>))}
        {st.open.sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, 5).map((r) => (
          <div key={r.id} className="dr-flag"><span className="dr-flag__dot dr-flag__dot--warning" />
            <span><Link to={recLink(r)}><b>{title(r)}</b></Link> · {String(r.data.status || 'Open')} <span className="muted small">· {pname(r.project_id)} · opened {ago(r.created_at)}</span></span></div>))}
        {st.fails.length + st.open.length > 11 && <p className="small muted" style={{ margin: '6px 0 0' }}>{st.fails.length} failed and {st.open.length} open in all; see each module.</p>}
      </section>
    </div>

    <section className="card">
      <h2>By QC module</h2>
      <table>
        <thead><tr><th>Module</th><th className="right">Records</th><th className="right hide-sm">Last 7 days</th><th className="right">Failed</th><th className="right hide-sm">Pending</th><th className="right">Open items</th><th className="right hide-sm">Pass rate</th><th className="hide-sm">Last entry</th></tr></thead>
        <tbody>{st.byModule.map((m) => (
          <tr key={m.m}>
            <td><Link to={`/org/${orgId}/m/${m.m}`}><b>{m.name}</b></Link></td>
            <td className="right">{m.total}</td><td className="right hide-sm">{m.week}</td>
            <td className={`right${m.fails ? ' warn-text' : ''}`}>{m.fails}</td><td className="right hide-sm">{m.pend}</td>
            <td className={`right${m.open ? ' warn-text' : ''}`}>{m.open}</td><td className="right hide-sm">{m.rate == null ? '—' : `${m.rate}%`}</td>
            <td className="hide-sm small muted">{m.last ? ago(m.last) : '—'}</td>
          </tr>))}</tbody>
      </table>
    </section>

    <section className="card">
      <h2>By project</h2>
      <table>
        <thead><tr><th>Project</th><th className="right">QC records</th><th className="right hide-sm">Last 7 days</th><th className="right">Failed</th><th className="right">Open items</th><th className="right">Forms to sign</th><th className="right hide-sm">Photos</th><th /></tr></thead>
        <tbody>{st.byProject.map((p) => (
          <tr key={p.pid}>
            <td><Link to={`/org/${orgId}/projects/${p.pid}`}><b>{pname(p.pid)}</b></Link></td>
            <td className="right">{p.total}</td><td className="right hide-sm">{p.week}</td>
            <td className={`right${p.fails ? ' warn-text' : ''}`}>{p.fails}</td><td className={`right${p.open ? ' warn-text' : ''}`}>{p.open}</td>
            <td className="right">{p.forms}</td><td className="right hide-sm">{p.photos}</td>
            <td className="right nowrap small"><Link className="link" to={`/org/${orgId}/projects/${p.pid}/photos`}>Photos</Link> · <Link className="link" to={`/org/${orgId}/projects/${p.pid}/turnover`}>Turnover</Link></td>
          </tr>))}</tbody>
      </table>
    </section>
  </>);
}
