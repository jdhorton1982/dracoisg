// Project proposals (Black Bull's proposal screen): list, edit, price schedule,
// Print / PDF on the letterhead, and file the PDF in the project's documents.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import type { Project } from '../lib/pm';
import { PROPOSAL_STATUS, loadLetterhead, proposalPdf, type Proposal, type ProposalData } from '../lib/proposal';
import { uploadRevision, nextRevisionLabel } from '../lib/docs';
import { ProjectHeader, Status, canManage } from '../components/PmParts';

const money = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const N = (v: string) => { const x = parseFloat(v.replace(/[$,\s]/g, '')); return isNaN(x) ? 0 : x; };

export function ProposalsList({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const [rows, setRows] = useState<Proposal[] | null>(null);
  useEffect(() => { supabase.from('proposals').select('*').eq('project_id', p.id).order('number').then(({ data }) => setRows((data as Proposal[]) ?? [])); }, [p.id]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Proposals are for managers and up.</p></div>;
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Proposals"><Link className="btn" to="../estimates">Estimates</Link></ProjectHeader>
      <p className="small muted">Draft a proposal from an estimate (open the estimate and press <b>Draft proposal</b>). Its price schedule, scope, exclusions and assumptions carry over.</p>
      <div className="pm-table card"><table>
        <thead><tr><th>No.</th><th>Date</th><th>Re</th><th>Pricing</th><th className="num">Total</th><th>Status</th></tr></thead>
        <tbody>{(rows ?? []).map((r) => (
          <tr key={r.id}><td className="mono"><Link to={r.id}>{r.number}</Link></td><td>{r.proposal_date}</td><td>{r.data.re}</td><td>{r.data.scenario}</td>
            <td className="num">{money(r.total)}</td><td><Status s={r.status} />{r.document_id && <div className="small muted">Filed</div>}</td></tr>))}
          {rows && !rows.length && <tr><td colSpan={6} className="muted">No proposals yet.</td></tr>}
        </tbody></table></div>
    </div>
  );
}

export function ProposalPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const { prid = '' } = useParams(); const nav = useNavigate();
  const [pr, setPr] = useState<Proposal | null | undefined>(undefined);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('proposals').select('*').eq('id', prid).maybeSingle();
    setPr(data as Proposal | null); setDirty(false);
  }, [prid]);
  useEffect(() => { load(); }, [load]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Proposals are for managers and up.</p></div>;
  if (pr === undefined) return <div className="pm muted">Loading…</div>;
  if (!pr) return <div className="pm"><p className="error">Proposal not found.</p><Link to="..">Back</Link></div>;
  const set = (patch: Partial<Proposal>) => { setPr({ ...pr, ...patch }); setDirty(true); };
  const setD = (k: keyof ProposalData) => (e: { target: { value: string } }) => set({ data: { ...pr.data, [k]: e.target.value } });
  const total = pr.items.reduce((s, i) => s + (Number(i.amount) || 0), 0);

  async function save(next = pr!) {
    setErr(''); setMsg('');
    const t = next.items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const { error } = await supabase.from('proposals').update({ number: next.number, proposal_date: next.proposal_date, validity_days: next.validity_days,
      status: next.status, items: next.items, total: t, data: next.data }).eq('id', next.id);
    if (error) { setErr(errorText(error)); return false; }
    setMsg('Saved.'); setDirty(false); setPr({ ...next, total: t }); return true;
  }
  async function pdfBytes() { return proposalPdf(pr!, p, await loadLetterhead(p.org_id)); }
  async function view() {
    setBusy('Making the PDF…');
    try { const b = await pdfBytes(); const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    catch (x) { setErr(errorText(x)); }
    setBusy('');
  }
  async function file() {
    if (dirty && !(await save())) return;
    setBusy('Filing in documents…'); setErr('');
    try {
      const b = await pdfBytes();
      let revision = '0';
      if (pr!.document_id) {
        const { data } = await supabase.from('document_revisions').select('revision').eq('document_id', pr!.document_id).order('uploaded_at', { ascending: false }).limit(1);
        revision = nextRevisionLabel((data?.[0] as { revision?: string } | undefined)?.revision);
      }
      const r = await uploadRevision({ orgId: p.org_id, projectId: p.id, documentId: pr!.document_id, file: new Blob([b], { type: 'application/pdf' }),
        fileName: `Proposal_${pr!.number}_${(p.number || p.name).replace(/[^\w.-]+/g, '_')}.pdf`, title: `Proposal ${pr!.number} — ${pr!.data.re || p.name}`,
        revision, docNumber: `PROP-${pr!.number}`, docType: 'correspondence', note: `${pr!.status} · ${money(total)}` });
      const { error } = await supabase.from('proposals').update({ document_id: r.document_id }).eq('id', pr!.id);
      if (error) throw error;
      setPr({ ...pr!, document_id: r.document_id }); setMsg(`Filed in the project's documents${pr!.document_id ? ` as rev ${revision}` : ''}.`);
    } catch (x) { setErr(errorText(x)); }
    setBusy('');
  }
  async function remove() {
    if (!window.confirm(`Delete proposal ${pr!.number}? A filed PDF stays in the documents.`)) return;
    const { error } = await supabase.from('proposals').delete().eq('id', pr!.id);
    if (error) setErr(errorText(error)); else nav('..');
  }

  const T = (k: keyof ProposalData, label: string, w: number, rows = 3) =>
    <label className={'w' + w}>{label}<textarea rows={rows} value={pr.data[k] ?? ''} onChange={setD(k)} /></label>;
  return (
    <div className="pm">
      <ProjectHeader p={p} title={`Proposal ${pr.number}`}>
        <Status s={pr.status} />
        <button className="btn" onClick={view} disabled={!!busy}>Print / PDF</button>
        <button className="btn" onClick={file} disabled={!!busy}>{pr.document_id ? 'File new revision' : 'File in documents'}</button>
        <button className="btn primary" onClick={() => save()} disabled={!dirty}>Save</button>
      </ProjectHeader>
      <p className="small muted">{p.number} · {p.name} · {pr.data.scenario} pricing</p>
      {busy && <p className="muted">{busy}</p>}{msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      <div className="card pm-form">
        <label className="w3">Proposal no.<input value={pr.number} onChange={(e) => set({ number: e.target.value })} /></label>
        <label className="w3">Date<input type="date" value={pr.proposal_date} onChange={(e) => set({ proposal_date: e.target.value })} /></label>
        <label className="w3">Valid for (days)<input inputMode="numeric" value={pr.validity_days} onChange={(e) => set({ validity_days: Math.max(1, Math.min(365, parseInt(e.target.value, 10) || 1)) })} /></label>
        <label className="w3">Status<select value={pr.status} onChange={(e) => set({ status: e.target.value as Proposal['status'] })}>{PROPOSAL_STATUS.map((s) => <option key={s}>{s}</option>)}</select></label>
        {T('to', 'To', 6)}{T('re', 'Re', 6)}{T('scope', 'Scope of work', 12, 8)}{T('exclusions', 'Exclusions', 12, 5)}{T('assumptions', 'Assumptions & clarifications', 12, 5)}
        {T('schedule', 'Schedule', 6, 2)}{T('terms', 'Payment terms', 6, 2)}
        <label className="w6">Signed by<input value={pr.data.signer ?? ''} onChange={setD('signer')} /></label>
        <label className="w6">Title<input value={pr.data.title ?? ''} onChange={setD('title')} /></label>
      </div>
      <div className="row between" style={{ margin: '16px 0 6px' }}><h2 className="pm-h2" style={{ margin: 0 }}>Price schedule</h2>
        <button className="btn sm" onClick={() => set({ items: [...pr.items, { desc: '', amount: 0 }] })}>Add line</button></div>
      <div className="pm-table card"><table>
        <thead><tr><th style={{ width: 50 }}>#</th><th>Description</th><th className="num" style={{ width: 170 }}>Amount</th><th style={{ width: 40 }} /></tr></thead>
        <tbody>
          {pr.items.map((it, i) => (
            <tr key={i}><td>{i + 1}</td>
              <td><input className="pm-cell" value={it.desc} onChange={(e) => set({ items: pr.items.map((x, j) => (j === i ? { ...x, desc: e.target.value } : x)) })} aria-label={`Line ${i + 1} description`} /></td>
              <td><input className="pm-cell num" inputMode="decimal" value={it.amount} onChange={(e) => set({ items: pr.items.map((x, j) => (j === i ? { ...x, amount: N(e.target.value) } : x)) })} aria-label={`Line ${i + 1} amount`} /></td>
              <td><button className="btn sm" onClick={() => set({ items: pr.items.filter((_, j) => j !== i) })} aria-label={`Remove line ${i + 1}`}>✕</button></td></tr>))}
          <tr className="pm-total"><td /><td><b>Total proposal price (base + alternates listed)</b></td><td className="num"><b>{money(total)}</b></td><td /></tr>
        </tbody></table></div>
      <div className="row" style={{ marginTop: 16 }}><button className="btn danger" onClick={remove}>Delete proposal</button></div>
    </div>
  );
}
