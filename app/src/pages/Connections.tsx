import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { errorText, functionsUrl, supabase, type OrgRole } from '../lib/supabase';
import { Modal, Status } from '../components/PmParts';
import { adpRun, adpWfn, download, loadWeek, paychex, timecards, type AdpSettings } from '../lib/exports';
import { weekEndingOf } from '../lib/payroll';

interface Provider { key: string; name: string; category: string; auth: string; status: 'live' | 'file_only' | 'planned'; syncs: string[]; description: string; sort_order: number }
interface Conn { id: string; provider_key: string; status: string; external_name: string | null; connected_at: string | null; last_error: string | null; settings: Record<string, string> | null }
interface LogRow { id: number; provider_key: string; action: string; ok: boolean; detail: Record<string, unknown>; created_at: string }

export const MCP_URL = functionsUrl('mcp');
/** Where each directly connected system lives on the integrations function. */
export const SYSTEM_PATH: Record<string, string> = { quickbooks_online: 'qbo', xero: 'xero', sage_intacct: 'intacct', netsuite: 'netsuite', gusto: 'gusto' };
/** What a connection needs from the company before it can send anything. */
const SETTINGS: Record<string, { key: string; label: string; hint: string; required?: boolean }[]> = {
  xero: [{ key: 'income_account', label: 'Sales account code', hint: 'Optional. e.g. 200. Left blank, the bookkeeper codes the draft in Xero.' }],
  sage_intacct: [{ key: 'income_account', label: 'Revenue GL account', hint: 'The account number invoice lines post to, e.g. 4010.', required: true },
    { key: 'location', label: 'Location ID', hint: 'Only if your company uses locations or entities.' }],
  netsuite: [{ key: 'item', label: 'Progress-billing item (internal ID)', hint: 'The internal ID of the service item invoice lines use.', required: true },
    { key: 'subsidiary', label: 'Subsidiary (internal ID)', hint: 'OneWorld accounts only; used when Draco creates a customer.' }],
  gusto: [{ key: 'time_zone', label: 'Time zone', hint: 'e.g. America/Chicago. Used on the time sheets sent to Gusto.' }],
};
const CAT: Record<string, string> = { accounting: 'Accounting', payroll: 'Payroll', construction_erp: 'Construction ERP', project: 'Project tools' };
const SYNC: Record<string, string> = { customers: 'Customers', projects: 'Jobs', invoices: 'Invoices from pay apps', time_activities: 'Time',
  vendors: 'Vendors', payroll_hours: 'Payroll hours', job_cost: 'Job cost', employees: 'Employees' };
const MCP_TOOLS = ['List my companies and projects', 'Project status: contract value, changes, completion, open and late items',
  'Search submittals, RFIs, change orders, dailies, punch and closeout', 'Open any record in full', 'Create RFIs and log deficiencies (asks first)',
  'Close RFIs and update punch items (asks first)', 'Billing and pay app status (managers)', 'Crew hours by week and cost code', 'Read project documents and the schedule',
  'Read the bid documents on an estimate and send a takeoff for you to review (managers; asks first)',
  'Build schedule activities from a project\'s documents and send them for you to review (asks first)',
  'Build a submittal register from the specifications and send it for you to review (asks first)',
  'File a small document, or one it wrote, in Document Control as a draft (asks first)',
  'Audit a project for turnover: read its QC records and file what it finds in Project Auditor (asks first)'];

export function Connections({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const loc = useLocation();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [conns, setConns] = useState<Conn[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [exporting, setExporting] = useState<Provider | null>(null);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [setup, setSetup] = useState<Provider | null>(null);
  const [gusto, setGusto] = useState<'hours' | null>(null);
  const [busy, setBusy] = useState('');
  // Which systems the Draco server can sign in to; unknown until the server answers.
  const [ready, setReady] = useState<Record<string, boolean> | null>(null);
  useEffect(() => { fetch(`${functionsUrl('integrations')}/ready`).then((r) => (r.ok ? r.json() : null)).then(setReady).catch(() => setReady(null)); }, []);
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const canExport = isAdmin || myRole === 'manager';

  const load = useCallback(async () => {
    const [p, c, l] = await Promise.all([
      supabase.from('integration_providers').select('*').order('sort_order'),
      supabase.from('integration_connections').select('id,provider_key,status,external_name,connected_at,last_error,settings').eq('org_id', orgId),
      supabase.from('integration_sync_log').select('id,provider_key,action,ok,detail,created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(25)]);
    setProviders((p.data as Provider[]) ?? []); setConns((c.data as Conn[]) ?? []); setLog((l.data as LogRow[]) ?? []);
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    const done = q.get('connected');
    if (done) setMsg(`${{ quickbooks_online: 'QuickBooks Online', xero: 'Xero', sage_intacct: 'Sage Intacct', netsuite: 'Oracle NetSuite', gusto: 'Gusto' }[done] ?? 'The system'} is connected.`);
    if (q.get('integration_error')) setErr(q.get('integration_error')!);
  }, [loc.search]);

  async function connect(p: Provider) {
    setErr('');
    const { data, error } = await supabase.rpc('begin_integration', { p_org: orgId, p_provider: p.key, p_return_to: `/org/${orgId}/connections` });
    if (error) { setErr(errorText(error)); return; }
    window.location.href = `${functionsUrl('integrations')}/${SYSTEM_PATH[p.key] ?? 'qbo'}/connect?state=${data as string}`;
  }
  async function disconnect(p: Provider) {
    const { error } = await supabase.rpc('disconnect_integration', { p_org: orgId, p_provider: p.key });
    if (error) setErr(errorText(error)); else { setMsg(`${p.name} disconnected.`); load(); }
  }
  /** Call the integrations function as the signed-in user. */
  async function call(path: string, body: Record<string, unknown>) {
    const { data: s } = await supabase.auth.getSession();
    const r = await fetch(`${functionsUrl('integrations')}/${path}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !j.made) throw new Error(j.error ?? 'That did not go through.');
    return j as Record<string, unknown>;
  }
  async function matchEmployees() {
    setErr(''); setMsg(''); setBusy('match');
    try {
      const j = await call('gusto/employees', { org_id: orgId }); const missing = (j.missing as string[]) ?? [];
      setMsg(`${j.matched} of your crew matched to Gusto employees by name.${missing.length ? ` Not found in Gusto: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}.` : ''}`);
      load();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(''); }
  }
  const pname = (k: string) => providers.find((p) => p.key === k)?.name ?? k;

  return (
    <div className="pm conn">
      {msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}

      <section className="card stack">
        <div className="row between"><h2 style={{ margin: 0 }}>AI connector (MCP)</h2><span className="pm-status pm-status--open">Preview</span></div>
        <p>Connect Claude, ChatGPT or another AI assistant to Draco. People sign in with their own Draco account, and the assistant sees only what they can see in Draco: their companies, their projects, and billing only if they're a manager.</p>
        <div className="conn-url"><code>{MCP_URL}</code>
          <button className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(MCP_URL); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } }}>{copied ? 'Copied' : 'Copy'}</button></div>
        <ol className="conn-steps">
          <li><b>Claude:</b> Settings → Connectors → Add custom connector. Name it “Draco” and paste the address above.</li>
          <li>Claude opens a Draco sign-in. Sign in (with MFA if your company requires it) and press <b>Allow</b>.</li>
          <li>Ask things like “Which RFIs are late on Hovey Station?” or “Log a punch item at pump P-2 for missing anchor bolt nuts.”</li>
        </ol>
        <details><summary>What the assistant can do</summary><ul>{MCP_TOOLS.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="small muted">Anything that changes a record is marked so the assistant asks before doing it. Every call is in the company's audit log. Remove access any time from the assistant's connector settings.</p></details>
      </section>

      <h2 className="pm-h2">Accounting and payroll</h2>
      <p className="small muted" style={{ marginTop: -8 }}>Only owners and admins can connect a system. Managers can download import files.</p>
      <div className="conn-grid">
        {providers.map((p) => {
          const c = conns.find((x) => x.provider_key === p.key);
          const on = c?.status === 'connected';
          return (
            <div key={p.key} className={`card conn-card conn-card--${p.status}`}>
              <div className="row between"><strong>{p.name}</strong>
                {on ? <span className="pm-status pm-status--good">Connected</span>
                  : c?.status === 'error' ? <span className="pm-status pm-status--bad">Reconnect</span>
                  : p.status === 'live' && ready?.[p.key] === false ? <span className="pm-status pm-status--open">Coming soon</span>
                  : p.status === 'live' ? <span className="pm-status">Not connected</span>
                  : p.status === 'file_only' ? <span className="pm-status pm-status--open">Import file</span>
                  : <span className="pm-status">Planned</span>}</div>
              <span className="small muted">{CAT[p.category]}</span>
              <p className="small">{p.description}</p>
              <div className="conn-syncs">{p.syncs.map((s) => <span key={s}>{SYNC[s] ?? s}</span>)}</div>
              {on && c?.external_name && <p className="small">Company: <b>{c.external_name}</b></p>}
              {c?.status === 'error' && c.last_error && <p className="small error">{c.last_error}</p>}
              {on && (SETTINGS[p.key] ?? []).some((f) => f.required && !c?.settings?.[f.key]) && <p className="small warn-text">Open Settings and fill in {SETTINGS[p.key]!.filter((f) => f.required).map((f) => `“${f.label}”`).join(' and ')} before sending.</p>}
              {on && ['xero', 'sage_intacct', 'netsuite'].includes(p.key) && <p className="small muted">Send from any submitted pay application.</p>}
              <div className="row">
                {p.status === 'live' && isAdmin && !on && ready?.[p.key] !== false && <button className="btn primary" onClick={() => connect(p)}>Connect</button>}
                {p.status === 'live' && !on && ready?.[p.key] === false && <span className="small muted">Built and waiting on Draco's developer account with {p.name}. Not open for sign-in yet.</span>}
                {on && isAdmin && SETTINGS[p.key] && <button className="btn" onClick={() => setSetup(p)}>Settings</button>}
                {on && canExport && p.key === 'gusto' && <button className="btn" disabled={busy === 'match'} onClick={matchEmployees}>{busy === 'match' ? 'Matching…' : 'Match employees'}</button>}
                {on && canExport && p.key === 'gusto' && <button className="btn primary" onClick={() => setGusto('hours')}>Send hours</button>}
                {p.status === 'live' && isAdmin && (on || c?.status === 'error') && <button className="btn" onClick={() => disconnect(p)}>Disconnect</button>}
                {p.status === 'file_only' && canExport && p.syncs.includes('payroll_hours') && <button className="btn" onClick={() => setExporting(p)}>Download hours file</button>}
                {p.key === 'quickbooks_desktop' && <span className="small muted">Download from any pay application.</span>}
                {p.status === 'planned' && <span className="small muted">On the roadmap — tell us if you need it.</span>}
              </div>
            </div>);
        })}
      </div>

      {log.length > 0 && (
        <div className="pm-table card"><table>
          <thead><tr><th>When</th><th>System</th><th>What</th><th>Result</th></tr></thead>
          <tbody>{log.map((l) => <tr key={l.id}><td className="nowrap">{new Date(l.created_at).toLocaleString()}</td><td>{pname(l.provider_key)}</td>
            <td>{l.action}{l.detail?.doc ? ` · ${String(l.detail.doc)}` : ''}{l.detail?.file ? ` · ${String(l.detail.file)}` : ''}</td>
            <td><Status s={l.ok ? 'Complete' : 'Rejected'} /></td></tr>)}</tbody>
        </table></div>)}

      {setup && <SettingsBox orgId={orgId} p={setup} fields={SETTINGS[setup.key] ?? []} current={conns.find((x) => x.provider_key === setup.key)?.settings ?? {}}
        onClose={() => setSetup(null)} onDone={() => { setSetup(null); setMsg(`${setup.name} settings saved.`); load(); }} />}
      {gusto && <GustoHours onClose={() => setGusto(null)} send={(week) => call('gusto/hours', { org_id: orgId, week_ending: week })} onDone={(m) => { setGusto(null); setMsg(m); load(); }} />}
      {exporting && <HoursExport orgId={orgId} p={exporting} onClose={() => setExporting(null)} onDone={(m) => { setExporting(null); setMsg(m); load(); }} />}
    </div>
  );
}

function HoursExport({ orgId, p, onClose, onDone }: { orgId: string; p: { key: string; name: string }; onClose: () => void; onDone: (m: string) => void }) {
  const lastSat = (() => { const d = new Date(); d.setDate(d.getDate() - 7); return weekEndingOf(d.toISOString().slice(0, 10)); })();
  const saved = (() => { try { return JSON.parse(localStorage.getItem('draco-adp') ?? '{}'); } catch { return {}; } })() as Partial<AdpSettings>;
  const [we, setWe] = useState(lastSat);
  const [s, setS] = useState<AdpSettings>({ coCode: saved.coCode ?? '', batchId: saved.batchId ?? '', perDiemCode: saved.perDiemCode ?? 'PD', deptByProject: saved.deptByProject ?? true });
  const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const wfn = p.key === 'adp_wfn';
  async function run(e: FormEvent) {
    e.preventDefault(); setErr(''); setInfo('');
    const week = weekEndingOf(we);
    const w = await loadWeek(orgId, week);
    if (!w.sheets.length) { setErr(w.unapproved ? `No approved timesheets for the week ending ${week} (${w.unapproved} waiting for approval).` : `No timesheets for the week ending ${week}.`); return; }
    if (wfn && (!/^[A-Z0-9]{3}$/i.test(s.coCode) || !s.batchId)) { setErr('Enter your ADP company code (3 characters) and a batch ID.'); return; }
    if (wfn) try { localStorage.setItem('draco-adp', JSON.stringify(s)); } catch { /* ignore */ }
    const f = wfn ? adpWfn(w, { ...s, coCode: s.coCode.toUpperCase() }) : p.key === 'adp_run' ? adpRun(w) : p.key === 'paychex' ? paychex(w) : timecards(w, p.name);
    download(f.name, f.text);
    const missing = [...w.emps.values()].filter((x) => !x.employee_no).length;
    await supabase.rpc('log_integration_export', { p_org: orgId, p_provider: p.key, p_action: 'hours.exported', p_detail: { file: f.name, week, rows: f.count } });
    if (w.unapproved || missing) setInfo(`${f.name} downloaded. ${w.unapproved ? `${w.unapproved} timesheet(s) not yet approved were left out. ` : ''}${missing ? `${missing} employee(s) have no employee number — add them under Crew so the payroll system can match them.` : ''}`);
    else onDone(`${f.name} downloaded — ${f.count} rows from approved timesheets.`);
  }
  return (
    <Modal title={`Hours file for ${p.name}`} onClose={onClose}>
      <form className="pm-form" onSubmit={run}>
        <label className="w4">Week ending (Saturday)<input type="date" value={we} onChange={(e) => setWe(e.target.value)} required /></label>
        {wfn && <>
          <label className="w2">ADP company code<input value={s.coCode} maxLength={3} onChange={(e) => setS({ ...s, coCode: e.target.value })} placeholder="ABC" /></label>
          <label className="w2">Batch ID<input value={s.batchId} maxLength={6} onChange={(e) => setS({ ...s, batchId: e.target.value })} placeholder="DRACO1" /></label>
          <label className="w2">Per diem earnings code<input value={s.perDiemCode} maxLength={3} onChange={(e) => setS({ ...s, perDiemCode: e.target.value })} /></label>
          <label className="w2 check"><input type="checkbox" checked={s.deptByProject} onChange={(e) => setS({ ...s, deptByProject: e.target.checked })} /> Job no. as Temp Dept</label>
        </>}
        <p className="small muted w12">Only approved timesheets go in the file. Employees are matched by their employee number{wfn ? ' (ADP file number)' : ''}. Check the earnings codes match your {p.name} setup before the first import.</p>
        {err && <p className="error w12">{err}</p>}{info && <p className="info w12">{info}</p>}
        <div className="w12 row"><button className="btn primary">Download</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}

function SettingsBox({ orgId, p, fields, current, onClose, onDone }: { orgId: string; p: { key: string; name: string }; fields: { key: string; label: string; hint: string; required?: boolean }[];
  current: Record<string, string>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>({ ...current }); const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const { error } = await supabase.rpc('set_integration_settings', { p_org: orgId, p_provider: p.key, p_settings: Object.fromEntries(fields.map((f) => [f.key, (v[f.key] ?? '').trim()])) });
    if (error) setErr(errorText(error)); else onDone();
  }
  return (
    <Modal title={`${p.name} settings`} onClose={onClose}>
      <form className="pm-form" onSubmit={save}>
        {fields.map((f) => <label key={f.key} className="w12">{f.label}{f.required ? ' *' : ''}
          <input value={v[f.key] ?? ''} maxLength={60} required={f.required} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} /><span className="small muted">{f.hint}</span></label>)}
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary">Save</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}

function GustoHours({ send, onClose, onDone }: { send: (week: string) => Promise<Record<string, unknown>>; onClose: () => void; onDone: (m: string) => void }) {
  const lastSat = (() => { const d = new Date(); d.setDate(d.getDate() - 7); return weekEndingOf(d.toISOString().slice(0, 10)); })();
  const [we, setWe] = useState(lastSat); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function run(e: FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const week = weekEndingOf(we); const j = await send(week);
      const bits = [`${j.made} time sheet(s) sent to Gusto for the week ending ${week}.`];
      if (j.skipped) bits.push(`${j.skipped} timesheet(s) were already sent.`);
      if (j.unmatched) bits.push(`${j.unmatched} employee(s) are not matched to Gusto yet — press Match employees, then send again.`);
      const errs = (j.errors as string[]) ?? []; if (errs.length) bits.push(`Gusto refused some: ${errs[0]}`);
      if (errs.length || j.unmatched) setErr(bits.join(' ')); else onDone(bits.join(' '));
    } catch (e2) { setErr(errorText(e2)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Send hours to Gusto" onClose={onClose}>
      <form className="pm-form" onSubmit={run}>
        <label className="w4">Week ending (Saturday)<input type="date" value={we} onChange={(e) => setWe(e.target.value)} required /></label>
        <p className="small muted w12">Only approved timesheets are sent, one Gusto time sheet per person per day, regular and overtime hours separately. A timesheet is sent once. In Gusto, press “Sync hours to payroll” to bring them into the pay run.</p>
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}
