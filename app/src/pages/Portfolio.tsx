// Company-wide project dashboard: every job on one screen — contract value,
// billing and retainage, open and late log items, pending changes, crew hours,
// proposals out and lab results waiting. Only projects the person can see are
// counted (the database's project access rules decide).
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, type OrgRole } from '../lib/supabase';
import { LOGS, contractValue, isLate, money, payAppCalc, type PayApp, type PmRecord, type Project, type SovLine } from '../lib/pm';
import type { TsRow } from '../lib/payroll';
import { Kpi, Phase, canManage } from '../components/PmParts';

const ACTIVE = ['Awarded', 'Active', 'Closeout'];
const sumN = (a: number[]) => a.reduce((s, x) => s + (Number(x) || 0), 0);
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
const pct = (x: number) => `${Math.round(x * 100)}%`;

interface Row { p: Project; cv: number; billed: number; ret: number; pctBilled: number; open: Record<string, number>; late: number; pendingCh: number; hours: number; nextDue: string | null }

export function Portfolio({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  const money$ = canManage(myRole);
  const [d, setD] = useState<{ projects: Project[]; recs: PmRecord[]; apps: PayApp[]; sov: SovLine[]; ts: { project_id: string; week_ending: string; rows: TsRow[] }[];
    proposals: { status: string; total: number }[]; lab: number } | null>(null);
  const [scope, setScope] = useState<'active' | 'all'>('active');

  useEffect(() => {
    (async () => {
      const [p, r, a, s, t, pr, lab] = await Promise.all([
        supabase.from('projects').select('id,org_id,name,number,client,location,phase,status,project_type,contract_amount,retainage_pct,duration_days,ntp_on,substantial_on,details').eq('org_id', orgId),
        supabase.from('pm_records').select('id,project_id,kind,number,status,due_on,amount,days,data').eq('org_id', orgId),
        money$ ? supabase.from('pay_apps').select('id,project_id,number,period_from,period_to,status,retainage_pct,prev_payments,lines').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        money$ ? supabase.from('sov_lines').select('id,project_id,item,description,scheduled,retainage,sort').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        supabase.from('timesheets').select('project_id,week_ending,rows').eq('org_id', orgId).gte('week_ending', daysAgo(13)),
        money$ ? supabase.from('proposals').select('status,total').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        supabase.from('lab_submissions').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('status', 'pending'),
      ]);
      setD({ projects: (p.data as Project[]) ?? [], recs: (r.data as PmRecord[]) ?? [], apps: (a.data as PayApp[]) ?? [], sov: (s.data as SovLine[]) ?? [],
        ts: (t.data as { project_id: string; week_ending: string; rows: TsRow[] }[]) ?? [], proposals: (pr.data as { status: string; total: number }[]) ?? [], lab: lab.count ?? 0 });
    })();
  }, [orgId, money$]);

  const rows: Row[] = useMemo(() => {
    if (!d) return [];
    const thisWeek = daysAgo(6);
    return d.projects.filter((p) => scope === 'all' || ACTIVE.includes(p.phase)).map((p) => {
      const recs = d.recs.filter((r) => r.project_id === p.id);
      const changes = recs.filter((r) => r.kind === 'change');
      const cv = contractValue(p, changes);
      const last = d.apps.filter((a) => a.project_id === p.id).sort((a, b) => b.number - a.number)[0];
      const calc = last ? payAppCalc(last, d.sov.filter((s) => s.project_id === p.id)) : null;
      const open: Record<string, number> = {}; let late = 0; let nextDue: string | null = null;
      for (const def of LOGS) {
        const rs = recs.filter((r) => r.kind === def.kind);
        open[def.kind] = rs.filter((r) => def.open.includes(r.status)).length;
        late += rs.filter((r) => isLate(def, r)).length;
        for (const r of rs) if (def.open.includes(r.status) && r.due_on && (!nextDue || r.due_on < nextDue)) nextDue = r.due_on;
      }
      const pendingCh = sumN(changes.filter((c) => ['Pending', 'Submitted'].includes(c.status)).map((c) => Number(c.amount)));
      const hours = sumN(d.ts.filter((t) => t.project_id === p.id && t.week_ending >= thisWeek).flatMap((t) => (t.rows ?? []).map((x) => sumN(x.st ?? []) + sumN(x.ot ?? []))));
      return { p, cv, billed: calc?.total ?? 0, ret: calc?.retainage ?? 0, pctBilled: cv ? (calc?.total ?? 0) / cv : 0, open, late, pendingCh, hours, nextDue };
    }).sort((a, b) => b.late - a.late || (b.p.number ?? '').localeCompare(a.p.number ?? ''));
  }, [d, scope]);

  if (!d) return <div className="pm muted">Loading…</div>;
  const T = (f: (r: Row) => number) => sumN(rows.map(f));
  const out = d.proposals.filter((x) => x.status === 'Sent');
  return (
    <div className="pm">
      <header className="pm-head">
        <div><Link className="pm-crumb" to="..">Projects</Link><h1>Company dashboard</h1><span className="small muted">{orgName} · every job you can see</span></div>
        <div className="seg"><button aria-selected={scope === 'active'} onClick={() => setScope('active')}>Active jobs</button><button aria-selected={scope === 'all'} onClick={() => setScope('all')}>All projects</button></div>
      </header>
      <div className="kpis">
        <Kpi label={scope === 'active' ? 'Active jobs' : 'Projects'} value={String(rows.length)} sub={money$ ? `${money(T((r) => r.cv))} contract value` : undefined} />
        {money$ && <Kpi label="Billed to date" value={money(T((r) => r.billed))} sub={`${money(T((r) => r.ret))} retainage held`} />}
        {money$ && <Kpi label="Pending changes" value={money(T((r) => r.pendingCh))} sub="PCOs and COs not yet executed" />}
        <Kpi label="Late items" value={String(T((r) => r.late))} sub="Open past their due date" warn={T((r) => r.late) > 0} />
        <Kpi label="Crew hours, last 7 days" value={Math.round(T((r) => r.hours)).toLocaleString()} sub="From crew timesheets" />
        {money$ && <Kpi label="Proposals out" value={money(sumN(out.map((x) => Number(x.total))))} sub={`${out.length} sent, waiting on an answer`} />}
        <Kpi label="Lab results to review" value={String(d.lab)} sub={<Link to={`/org/${orgId}/lab`}>Open lab results</Link>} />
      </div>
      <div className="pm-table card"><table>
        <thead><tr><th>No.</th><th>Project</th><th>Phase</th>{money$ && <><th className="num">Contract</th><th className="num">Billed</th></>}
          <th className="num">RFIs</th><th className="num">Submittals</th><th className="num">Punch</th><th className="num">Late</th>{money$ && <th className="num">Pending changes</th>}<th className="num">Hours (7d)</th><th>Next due</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.p.id}>
            <td className="mono">{r.p.number ?? '—'}</td>
            <td><Link to={`../${r.p.id}`}><strong>{r.p.name}</strong></Link><div className="small muted">{r.p.client ?? ''}</div></td>
            <td><Phase p={r.p.phase} /></td>
            {money$ && <><td className="num">{money(r.cv)}</td><td className="num">{money(r.billed)}<div className="small muted">{pct(r.pctBilled)}</div></td></>}
            <td className="num">{r.open.rfi || ''}</td><td className="num">{r.open.submittal || ''}</td><td className="num">{r.open.deficiency || ''}</td>
            <td className="num">{r.late ? <b className="warn-text">{r.late}</b> : ''}</td>
            {money$ && <td className="num">{r.pendingCh ? money(r.pendingCh) : ''}</td>}
            <td className="num">{r.hours ? Math.round(r.hours).toLocaleString() : ''}</td>
            <td>{r.nextDue ?? ''}</td>
          </tr>))}
          {!rows.length && <tr><td colSpan={12} className="muted">No {scope === 'active' ? 'active ' : ''}projects.</td></tr>}
        </tbody></table></div>
    </div>
  );
}
