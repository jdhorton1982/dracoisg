import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, supabase } from '../lib/supabase';
import { useOrg } from '../lib/org';
import { Modal } from '../components/PmParts';
import { download, toCsv } from '../lib/exports';
import { MCP_URL } from './Connections';
import { QC_MODULES } from '../lib/qc';
import { SEV_LABEL, SEV_ORDER, loadFindings, runChecks, saveRun, type AuditRun, type AuditStats, type Finding, type Severity } from '../lib/auditor';

interface Proj { id: string; org_id: string; name: string; number: string | null }
type Show = 'open' | 'accepted' | 'cleared';

// Project Auditor: goes through everything on file for a project and lists what would
// leave the turnover book short. Draco's own checks run here; an AI assistant connected
// through the MCP connector can read the same records and add what it finds.
export default function ProjectAuditor() {
  const { current, modules } = useOrg();
  const orgId = current?.org_id ?? '', orgName = current?.org_name ?? '', role = current?.role;
  const canWrite = role === 'owner' || role === 'admin' || role === 'manager' || role === 'inspector';
  const [qs, setQs] = useSearchParams();
  const [projects, setProjects] = useState<Proj[]>([]);
  const pid = qs.get('p') ?? '';
  const p = projects.find((x) => x.id === pid) ?? null;
  const [findings, setFindings] = useState<Finding[]>([]); const [runs, setRuns] = useState<AuditRun[]>([]);
  const [stats, setStats] = useState<AuditStats | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [show, setShow] = useState<Show>('open'); const [area, setArea] = useState(''); const [accepting, setAccepting] = useState<Finding | null>(null);

  useEffect(() => {
    if (!orgId) return;
    supabase.from('projects').select('id, org_id, name, number').eq('org_id', orgId).order('number', { ascending: false }).then(({ data }) => {
      const ps = (data as Proj[]) ?? []; setProjects(ps);
      if (!qs.get('p') && ps[0]) setQs({ p: ps[0].id }, { replace: true });
    });
  }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(async () => {
    if (!pid) return;
    try { const r = await loadFindings(pid); setFindings(r.findings); setRuns(r.runs); } catch (e) { setErr(errorText(e)); }
  }, [pid]);
  useEffect(() => { setFindings([]); setRuns([]); setStats(null); setMsg(''); setErr(''); setArea(''); load(); }, [load]);

  async function run() {
    if (!p) return; setBusy(true); setErr(''); setMsg('');
    try {
      const r = await runChecks(p, modules.map((m) => m.module_key));
      const sorted = [...r.findings].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity));
      await saveRun(p.id, sorted, `Checked ${r.stats.records} QC records, ${r.stats.forms} forms and ${r.stats.documents} documents.`);
      setStats(r.stats); await load();
      setMsg(sorted.length > 2000 ? `The audit found ${sorted.length} items; the 2,000 most serious are listed. Clear those and run it again.` : sorted.length ? `Audit finished: ${sorted.length} item(s) found.` : 'Audit finished: nothing found.');
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }
  async function setStatus(f: Finding, status: 'open' | 'accepted', note?: string) {
    setErr('');
    const { error } = await supabase.rpc('set_audit_finding', { p_id: f.id, p_status: status, p_note: note ?? null });
    if (error) setErr(errorText(error)); else load();
  }

  const open = findings.filter((f) => f.status === 'open');
  const count = (s: Severity) => open.filter((f) => f.severity === s).length;
  const listed = useMemo(() => findings.filter((f) => f.status === show && (!area || f.area === area)), [findings, show, area]);
  const areas = useMemo(() => { const m = new Map<string, number>(); for (const f of findings.filter((x) => x.status === show)) m.set(f.area, (m.get(f.area) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [findings, show]);
  const last = runs[0];
  const where = (f: Finding) => {
    if (!p) return null;
    if (f.module && f.tab && QC_MODULES[f.module]) return `/org/${orgId}/m/${f.module}?p=${p.id}&t=${f.tab}`;
    if (f.area === 'Forms') return `/org/${orgId}/projects/${p.id}/forms`;
    if (f.area === 'Documents') return `/org/${orgId}/projects/${p.id}/documents`;
    if (f.area === 'Turnover book') return `/org/${orgId}/projects/${p.id}/turnover`;
    if (f.area === 'Project records') return `/org/${orgId}/projects/${p.id}`;
    return null;
  };
  function exportCsv() {
    if (!p) return;
    const rows = findings.filter((f) => f.status !== 'cleared').map((f) => [SEV_LABEL[f.severity], f.area, f.title, f.detail, f.status === 'accepted' ? 'Accepted as is' : 'Open', f.note ?? '', f.source === 'assistant' ? 'AI assistant' : 'Draco check', f.found_at.slice(0, 10)]);
    download(`${(p.number ?? 'project').replace(/\W+/g, '-')}-audit-${new Date().toISOString().slice(0, 10)}.csv`, toCsv([['Priority', 'Area', 'Finding', 'Detail', 'Status', 'Reason accepted', 'Found by', 'First found'], ...rows]));
  }
  const ready = !!last && !open.length;

  return (
    <div className="qc pa">
      <header className="pm-head">
        <div><span className="pm-crumb">{orgName}</span><h1>Project Auditor</h1></div>
        <div className="row">
          <select aria-label="Project" value={pid} onChange={(e) => setQs({ p: e.target.value })}>
            {projects.map((x) => <option key={x.id} value={x.id}>{x.number ? `${x.number} ` : ''}{x.name}</option>)}
          </select>
          {findings.length > 0 && <button className="btn" onClick={exportCsv}>Download list</button>}
          {canWrite && <button className="btn primary" disabled={busy || !p} onClick={run}>{busy ? 'Checking…' : last ? 'Run audit again' : 'Run audit'}</button>}
        </div>
      </header>
      {msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      {!projects.length && <div className="card"><p className="muted">No projects yet. Start a project, enter its records, then audit it here before turnover.</p></div>}

      {p && <>
        <section className="card stack">
          <div className="kpis">
            <div className={`dr-kpi pa-kpi ${ready ? 'pa-kpi--ok' : ''}`}><span>Turnover</span><b>{!last ? 'Not audited' : ready ? 'Ready' : 'Not ready'}</b>
              <em>{!last ? 'Run the audit to find out' : ready ? 'Nothing open' : `${open.length} item(s) open`}</em></div>
            {SEV_ORDER.map((s) => <div key={s} className={`dr-kpi pa-kpi pa-kpi--${s}`}><span>{SEV_LABEL[s]}</span><b>{count(s)}</b>
              <em>{s === 'high' ? 'Would leave the book short or wrong' : s === 'medium' ? 'Open or unfinished' : 'Worth a look'}</em></div>)}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            {last ? <>Last audit {new Date(last.created_at).toLocaleString()} by {last.source === 'assistant' ? 'an AI assistant' : 'Draco\'s checks'}{last.counts.new ? `, ${last.counts.new} new` : ''}{last.counts.cleared ? `, ${last.counts.cleared} cleared since the one before` : ''}. </> : null}
            {stats && <>Looked at {stats.records} QC record(s){stats.modules.length ? ` in ${stats.modules.join(', ')}` : ''}, {stats.forms} form(s), {stats.documents} document(s){stats.book ? ` and the turnover book "${stats.book}"` : ''}.</>}
          </p>
          <details><summary>What the audit checks</summary>
            <ul className="pa-checks">
              <li><b>Materials:</b> every record has its MTR or attachment; heat numbers used on welds have a material record behind them.</li>
              <li><b>Welds:</b> a welder, a procedure and a date on each; the welder is qualified on file and was current on the weld date; the procedure is on file; required PWHT has a record.</li>
              <li><b>Reader sheets and NDE:</b> welds that call for 100% NDE are on a reader sheet; rejects have an accepted re-shoot; the sheet is attached; the technician's certification is on file and was current.</li>
              <li><b>Equipment and calibration:</b> certificates attached, nothing expired, nothing expiring in the next 30 days.</li>
              <li><b>Every QC section:</b> blank or duplicate numbers, results still open or failed, references to a drawing, plan or procedure that is not on file.</li>
              <li><b>Forms and documents:</b> forms signed and locked, no failed results; documents have a file and are approved.</li>
              <li><b>Project records:</b> open RFIs, deficiencies, submittals and closeout items.</li>
              <li><b>Turnover book:</b> one exists and none of its sections is empty.</li>
            </ul>
            <p className="small muted">These are rules over what is on file. They cannot tell whether a number was typed wrong or a record was never entered at all; an AI assistant reading the documents can catch more of that.</p>
          </details>
        </section>

        <section className="card stack">
          <div className="row between">
            <div className="frm-view" role="group" aria-label="Which findings">
              {(['open', 'accepted', 'cleared'] as Show[]).map((s) => <button key={s} type="button" aria-pressed={show === s} onClick={() => { setShow(s); setArea(''); }}>
                {s === 'open' ? 'Open' : s === 'accepted' ? 'Accepted as is' : 'Cleared'} ({findings.filter((f) => f.status === s).length})</button>)}
            </div>
            {areas.length > 1 && <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
              <option value="">All areas</option>{areas.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}</select>}
          </div>
          {!listed.length && <p className="muted">{!last ? 'No audit has been run on this project yet.' : show === 'open' ? 'Nothing open. This project\'s records are ready for turnover as far as the audit can tell.' : 'Nothing here.'}</p>}
          {SEV_ORDER.map((s) => { const rows = listed.filter((f) => f.severity === s); if (!rows.length) return null;
            return (
              <div key={s} className="pa-group">
                <h3 className={`pa-sev pa-sev--${s}`}>{SEV_LABEL[s]} <span>{rows.length}</span></h3>
                <ul className="pa-list">{rows.slice(0, 300).map((f) => { const to = where(f);
                  return (
                    <li key={f.id} className="pa-item">
                      <div className="pa-item__main">
                        <strong>{f.title}</strong> <span className="pa-area">{f.area}</span>{f.source === 'assistant' && <span className="pa-ai">AI assistant</span>}
                        <p>{f.detail}</p>
                        {f.note && <p className="small muted">Accepted as is: {f.note}</p>}
                      </div>
                      <div className="pa-item__act">
                        {to && <Link className="btn sm" to={to}>Open</Link>}
                        {canWrite && f.status === 'open' && <button className="btn sm" onClick={() => setAccepting(f)}>Accept as is</button>}
                        {canWrite && f.status === 'accepted' && <button className="btn sm" onClick={() => setStatus(f, 'open')}>Reopen</button>}
                      </div>
                    </li>); })}</ul>
                {rows.length > 300 && <p className="small muted">Showing the first 300 of {rows.length}. Pick an area to narrow the list, or download it.</p>}
              </div>); })}
        </section>

        <section className="card stack">
          <h2 style={{ margin: 0 }}>Audit with an AI assistant</h2>
          <p>An assistant connected to Draco reads this project's records, documents and forms through the connector, looks for what the rules above cannot see, and files what it finds in this list, marked “AI assistant”. It sees only what the signed-in person can see, and asks before it files anything.</p>
          <div className="conn-url"><code>{MCP_URL}</code></div>
          <p className="small muted">Connect it once under <Link to={`/org/${orgId}/connections`}>Connections</Link>, then ask, for example: “Audit {p.number ? `${p.number} ` : ''}{p.name} in Draco for turnover. Check heat numbers against the MTRs, welds against the reader sheets, and equipment against its certificates, then file what you find.”</p>
        </section>
      </>}

      {accepting && <AcceptBox f={accepting} onClose={() => setAccepting(null)} onSave={async (note) => { await setStatus(accepting, 'accepted', note); setAccepting(null); }} />}
    </div>
  );
}

function AcceptBox({ f, onClose, onSave }: { f: Finding; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  return (
    <Modal title="Accept as is" onClose={onClose}>
      <form className="pm-form" onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(note.trim()); }}>
        <p className="w12"><b>{f.title}</b><br /><span className="small muted">{f.detail}</span></p>
        <label className="w12">Why is this acceptable for turnover?
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} required placeholder="e.g. Client waived NDE on this line, see RFI 014" /></label>
        <p className="small muted w12">The reason is kept with the finding and in the audit log. The finding stays out of the open list even if the audit is run again.</p>
        <div className="w12 row"><button className="btn primary">Accept</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}
