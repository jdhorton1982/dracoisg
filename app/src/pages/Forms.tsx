import { FormSheet } from './FormSheet';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { libraryForm, type FormField } from '../lib/formLibrary';
import { EMAIL_RE, MailNotSetUp, cancelSignRequest, createSignRequest, loadSignRequests, parseEmails, sendFormEmail, type SignRequest as SignReq } from '../lib/formMail';
import { availableForms, evaluate, fixedRows, formPdf, blankFormPdf, formPackPdf, ticked, type AvailableForm, type FormRecord } from '../lib/forms';
import { uploadRevision } from '../lib/docs';
import { QC_MODULES } from '../lib/qc';
import { Photos } from '../components/Photos';
import { asPhotos } from '../lib/photos';
import { Kpi, Modal, Status, canManage, canWrite } from '../components/PmParts';

export const MOD_LABEL: Record<string, string> = { safety: 'Safety', quality_program: 'Quality', field_ops: 'Field Ops', row_progress: 'Right-of-Way Progress',
  ...Object.fromEntries(Object.entries(QC_MODULES).map(([k, m]) => [k, m.name])) };

/** Forms for one project, or company-wide (projectId null) across all projects. */
export function FormsPage({ orgId, orgName, projectId, projectLabel, myRole, header }: {
  orgId: string; orgName: string; projectId: string | null; projectLabel: string | null; myRole: OrgRole | null; header: React.ReactNode;
}) {
  const [qs, setQs] = useSearchParams();
  const module = qs.get('m') ?? undefined; const open = qs.get('f');
  const [recs, setRecs] = useState<FormRecord[] | null>(null);
  const [forms, setForms] = useState<AvailableForm[]>([]);
  const [projects, setProjects] = useState<{ id: string; number: string | null; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [packing, setPacking] = useState(false);
  const [status, setStatus] = useState(''); const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    let qy = supabase.from('form_records').select('*').eq('org_id', orgId).order('created_at', { ascending: false }).limit(500);
    if (projectId) qy = qy.eq('project_id', projectId);
    if (module) qy = qy.eq('module_key', module);
    const { data } = await qy; setRecs((data as FormRecord[]) ?? []);
  }, [orgId, projectId, module]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { availableForms(orgId, module).then(setForms); }, [orgId, module]);
  useEffect(() => { if (!projectId) supabase.from('projects').select('id,number,name').eq('org_id', orgId).then(({ data }) => setProjects((data as typeof projects) ?? [])); }, [orgId, projectId]);

  async function create(f: AvailableForm, picked: string | null) {
    setErr('');
    const pid = projectId ?? picked;
    const same = (recs ?? []).filter((r) => r.template_key === f.key && r.project_id === pid);
    const n = same.reduce((m, r) => Math.max(m, parseInt(r.number.replace(/\D+/g, ''), 10) || 0), 0) + 1;
    const { data, error } = await supabase.from('form_records').insert({ org_id: orgId, project_id: pid, module_key: f.module, template_source: f.source,
      template_key: f.key, template_name: f.name, template_version: f.version, schema: { fields: f.fields, prefix: f.prefix },
      number: `${f.prefix}-${String(n).padStart(3, '0')}`, data: {} }).select('id').single();
    if (error) { setErr(errorText(error)); return; }
    setPicking(false); await load(); setQs({ ...(module ? { m: module } : {}), f: (data as { id: string }).id });
  }

  const shown = (recs ?? []).filter((r) => (!status || r.status === status) && (!q || `${r.number} ${r.template_name} ${r.title ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const openRec = recs?.find((r) => r.id === open);
  const pname = (id: string | null) => { const p = projects.find((x) => x.id === id); return p ? `${p.number ?? ''} ${p.name}`.trim() : projectLabel ?? 'Company'; };
  const week = Date.now() - 7 * 864e5;
  if (openRec) return <FormFill rec={openRec} orgName={orgName} projectLabel={openRec.project_id ? pname(openRec.project_id) : null} myRole={myRole}
    onBack={() => { setQs(module ? { m: module } : {}); load(); }} />;
  return (
    <div className="pm">
      {header}
      {err && <p className="error">{err}</p>}
      <div className="kpis">
        <Kpi label="Drafts" value={String((recs ?? []).filter((r) => r.status === 'draft').length)} sub="Being filled in" />
        <Kpi label="Waiting for sign-off" value={String((recs ?? []).filter((r) => r.status === 'submitted').length)} sub="Signed by some, not locked" />
        <Kpi label="Locked this week" value={String((recs ?? []).filter((r) => r.status === 'locked' && Date.parse(r.locked_at ?? '') > week).length)} sub="Filed in documents" />
        <Kpi label="Failed items" value={String((recs ?? []).filter((r) => r.result === 'fail' && r.status !== 'void').length)} sub="Outside acceptance" warn={(recs ?? []).some((r) => r.result === 'fail' && r.status !== 'void')} />
      </div>
      <div className="pm-toolbar">
        {canWrite(myRole) && <button className="btn primary" onClick={() => setPicking(true)}>New form</button>}
        <button className="btn" onClick={() => setPacking(true)} disabled={!forms.length}>Form pack</button>
        <input type="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="draft">Draft</option><option value="submitted">Waiting for sign-off</option><option value="locked">Locked</option><option value="void">Void</option></select>
      </div>
      {recs === null ? <p className="muted">Loading…</p> : !shown.length ? <div className="card center"><p className="muted">No forms yet.{canWrite(myRole) ? ' Press New form to start one.' : ''}</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>No.</th><th>Form</th>{!projectId && <th>Project</th>}<th>Date</th><th>Status</th><th>Result</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id} onClick={() => setQs({ ...(module ? { m: module } : {}), f: r.id })}>
              <td className="mono">{r.number}</td><td><strong>{r.template_name}</strong>{r.title && <div className="small muted">{r.title}</div>}</td>
              {!projectId && <td className="small">{pname(r.project_id)}</td>}
              <td className="nowrap">{r.record_date}</td>
              <td><Status s={r.status === 'submitted' ? 'Waiting for sign-off' : r.status === 'locked' ? 'Locked' : r.status === 'void' ? 'Void' : 'Draft'} /></td>
              <td>{r.result ? <span className={`pm-status pm-status--${r.result === 'pass' ? 'good' : r.result === 'fail' ? 'bad' : 'open'}`}>{r.result.toUpperCase()}</span> : '—'}</td></tr>))}</tbody>
        </table></div>)}
      {packing && <PackPicker forms={forms} module={module} orgId={orgId} orgName={orgName} projectLabel={projectLabel} onClose={() => setPacking(false)} />}
      {picking && <PickForm forms={forms} orgId={orgId} orgName={orgName} projectLabel={projectLabel ?? null} projects={projectId ? null : projects} onClose={() => setPicking(false)} onPick={create} />}
    </div>
  );
}

async function orgLetterhead(orgId: string) {
  const { data: org } = await supabase.from('organizations').select('name,logo_path').eq('id', orgId).single();
  let logo: ArrayBuffer | null = null, logoMime: string | null = null;
  if (org?.logo_path) { const d = await supabase.storage.from('branding').download(org.logo_path); if (d.data) { logo = await d.data.arrayBuffer(); logoMime = d.data.type; } }
  return { name: (org?.name as string | undefined) ?? '', logo, logoMime };
}
function savePdf(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const modOf = (f: AvailableForm) => MOD_LABEL[f.module ?? ''] ?? 'Other forms';

/** A module's forms as one PDF behind a cover sheet: blank, on the company's letterhead, fillable on screen. */
function PackPicker({ forms, module, orgId, orgName, projectLabel, onClose }: { forms: AvailableForm[]; module?: string; orgId: string; orgName: string; projectLabel: string | null; onClose: () => void }) {
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const groups = useMemo(() => {
    const g = new Map<string, AvailableForm[]>(); for (const f of forms) g.set(modOf(f), [...(g.get(modOf(f)) ?? []), f]);
    return [...g.entries()];
  }, [forms]);
  async function make(title: string, list: AvailableForm[]) {
    setBusy(title); setErr('');
    try {
      const lh = await orgLetterhead(orgId);
      const bytes = await formPackPdf(list, { orgId, orgName: orgName || lh.name, projectLabel, logo: lh.logo, logoMime: lh.logoMime, title, groupOf: list.length > 20 ? modOf : undefined });
      savePdf(bytes, `${title.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`);
    } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }
  return (
    <Modal title="Form pack" onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>Every form for a module in one PDF, blank, on your letterhead, behind a cover sheet that lists them. Print it, or type into it on screen. A form your company customized in Creator replaces the standard one.</p>
      {err && <p className="error">{err}</p>}
      <div className="stack">
        {groups.map(([g, list]) => (
          <div key={g} className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span><strong>{g}</strong> <span className="small muted">{list.length} form{list.length === 1 ? '' : 's'}</span></span>
            <button className="btn sm" disabled={!!busy} onClick={() => make(`${g} form pack`, list)}>{busy === `${g} form pack` ? 'Building…' : 'Download'}</button>
          </div>))}
        {groups.length > 1 && !module && (
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <span><strong>All forms</strong> <span className="small muted">{forms.length} forms{forms.length > 20 ? ' · print only' : ''}</span></span>
            <button className="btn sm" disabled={!!busy} onClick={() => make('Company form pack', forms)}>{busy === 'Company form pack' ? 'Building…' : 'Download'}</button>
          </div>)}
      </div>
    </Modal>
  );
}

function PickForm({ forms, orgId, orgName, projectLabel, projects, onClose, onPick }: { forms: AvailableForm[]; orgId: string; orgName: string; projectLabel: string | null; projects: { id: string; number: string | null; name: string }[] | null;
  onClose: () => void; onPick: (f: AvailableForm, pid: string | null) => void }) {
  const [pid, setPid] = useState<string>('');
  const groups = useMemo(() => {
    const g = new Map<string, AvailableForm[]>();
    for (const f of forms) { const k = f.source === 'creator' ? 'Your company forms' : MOD_LABEL[f.module ?? ''] ?? 'Forms'; g.set(k, [...(g.get(k) ?? []), f]); }
    return [...g.entries()];
  }, [forms]);
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  /** The form with nothing filled in, on the company's letterhead, to print and complete by hand. */
  async function blank(f: AvailableForm) {
    setBusy(f.key); setErr('');
    try {
      const lh = await orgLetterhead(orgId);
      const pr = projects?.find((p) => p.id === pid);
      const bytes = await blankFormPdf(f, { orgId, orgName: orgName || lh.name, projectLabel: pr ? `${pr.number ?? ''} ${pr.name}`.trim() : projectLabel, logo: lh.logo, logoMime: lh.logoMime });
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }
  return (
    <Modal title="New form" onClose={onClose} wide>
      {err && <p className="error">{err}</p>}
      {projects && <label className="small" style={{ marginBottom: 12 }}>Project<select value={pid} onChange={(e) => setPid(e.target.value)}>
        <option value="">Company-wide (no project)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}</select></label>}
      {groups.map(([g, list]) => (
        <div key={g} style={{ marginBottom: 14 }}><h3 style={{ margin: '0 0 8px' }}>{g}</h3>
          <div className="frm-pick">{list.map((f) => (
            <div key={`${f.source}:${f.key}`} className="card frm-pick__item">
              <button type="button" className="frm-pick__go" onClick={() => onPick(f, pid || null)}>
                <strong>{f.name}</strong><span className="small muted">{f.description ?? `${f.fields.length} fields`}</span></button>
              <button type="button" className="btn sm frm-pick__blank" disabled={busy === f.key} onClick={() => blank(f)}>{busy === f.key ? 'Building…' : 'Blank PDF'}</button>
            </div>))}</div></div>))}
    </Modal>
  );
}

// ----------------------------------------------------------------- fill
function FormFill({ rec: initial, orgName: orgNameIn, projectLabel, myRole, onBack }: { rec: FormRecord; orgName: string; projectLabel: string | null; myRole: OrgRole | null; onBack: () => void }) {
  const { session } = useAuth();
  const [orgName, setOrgName] = useState(orgNameIn);
  useEffect(() => { if (!orgNameIn) supabase.from('organizations').select('name').eq('id', initial.org_id).single().then(({ data }) => setOrgName(data?.name ?? '')); }, [orgNameIn, initial.org_id]);
  const [rec, setRec] = useState(initial);
  const [data, setData] = useState<Record<string, unknown>>(initial.data ?? {});
  const [saving, setSaving] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [signing, setSigning] = useState<FormField | null>(null);
  // Form view (the sheet you type on) or the plain field list. Remembered on this device.
  const [view, setViewState] = useState<'sheet' | 'list'>(() => { try { const v = localStorage.getItem('draco.formview'); if (v === 'sheet' || v === 'list') return v; } catch { /* default below */ }
    return window.matchMedia('(max-width: 700px)').matches ? 'list' : 'sheet'; });
  const setView = (v: 'sheet' | 'list') => { setViewState(v); try { localStorage.setItem('draco.formview', v); } catch { /* lasts this visit */ } };
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const timer = useRef<number | undefined>(undefined);
  const locked = rec.status === 'locked' || rec.status === 'void';
  const editable = canWrite(myRole) && !locked;
  const fields = rec.schema.fields;
  const ev = evaluate(fields, data);
  useEffect(() => { supabase.rpc('org_member_names', { p_org: rec.org_id }).then(({ data: d }) => setNames(new Map(((d ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name])))); }, [rec.org_id]);

  const latest = useRef<Record<string, unknown>>(initial.data ?? {});
  const set = (id: string, v: unknown) => {
    // Always build on the newest values so quick taps never overwrite each other.
    const next = { ...latest.current, [id]: v }; latest.current = next; setData(next);
    if (rec.signatures.length) setMsg('Changing an entry clears the signatures — they will need to sign again.');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      setSaving('Saving…');
      const cur = latest.current;
      const { data: row, error } = await supabase.from('form_records').update({ data: cur, result: evaluate(fields, cur).result }).eq('id', rec.id).select('*').single();
      if (error) { setErr(errorText(error)); setSaving(''); return; }
      setRec(row as FormRecord); setSaving('Saved');
    }, 700);
  };
  async function sign(f: FormField, name: string) {
    setErr('');
    window.clearTimeout(timer.current);
    if (JSON.stringify(latest.current) !== JSON.stringify(rec.data)) {
      const { error } = await supabase.from('form_records').update({ data: latest.current, result: evaluate(fields, latest.current).result }).eq('id', rec.id);
      if (error) { setErr(errorText(error)); return; }
    }
    const { data: row, error } = await supabase.rpc('sign_form', { p_record: rec.id, p_field: f.id, p_name: name });
    if (error) { setErr(errorText(error)); return; }
    setRec(row as FormRecord); setMsg(`${f.label} signed.`);
  }
  async function lock() {
    setErr('');
    if (ev.missing.length) { setErr(`Fill in: ${ev.missing.join(', ')}`); return; }
    setSaving('Building the signed PDF…');
    try {
      const { data: org } = await supabase.from('organizations').select('name,logo_path').eq('id', rec.org_id).single();
      let logo: ArrayBuffer | null = null, logoMime: string | null = null;
      if (org?.logo_path) { const d = await supabase.storage.from('branding').download(org.logo_path); if (d.data) { logo = await d.data.arrayBuffer(); logoMime = d.data.type; } }
      const bytes = await formPdf({ rec: { ...rec, data, status: 'locked' }, orgName: orgName || org?.name || '', projectLabel, logo, logoMime, names });
      const up = await uploadRevision({ orgId: rec.org_id, projectId: rec.project_id, file: new Blob([bytes], { type: 'application/pdf' }),
        fileName: `${rec.number}.pdf`, title: `${rec.template_name} ${rec.number}`, docNumber: rec.number, docType: 'form', moduleKey: rec.module_key ?? undefined,
        note: `Signed and locked form (${ev.result.toUpperCase()})` });
      const { data: row, error } = await supabase.rpc('lock_form', { p_record: rec.id, p_document: up.document_id, p_result: ev.result });
      if (error) throw error;
      setRec(row as FormRecord); setMsg('Signed, locked and filed in Documents.');
    } catch (e) { setErr(errorText(e)); }
    setSaving('');
  }
  async function preview() {
    const bytes = await formPdf({ rec: { ...rec, data }, orgName, projectLabel, names });
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  // The same PDF every way out: view, print, share sheet, or an email with it attached.
  const pdfName = `${rec.number} ${rec.template_name}`.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '.pdf';
  const pdfBytes = () => formPdf({ rec: { ...rec, data }, orgName, projectLabel, names });
  async function printPdf() {
    setErr(''); try { const url = URL.createObjectURL(new Blob([await pdfBytes()], { type: 'application/pdf' }));
      const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; fr.src = url;
      fr.onload = () => { try { fr.contentWindow?.focus(); fr.contentWindow?.print(); } catch { window.open(url, '_blank'); } };
      document.body.appendChild(fr); setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 120_000); } catch (e) { setErr(errorText(e)); }
  }
  async function sharePdf(email: boolean) {
    setErr(''); setMsg('');
    try {
      const bytes = await pdfBytes(); const file = new File([bytes], pdfName, { type: 'application/pdf' });
      const title = `${rec.template_name} ${rec.number}`, text = `${title}${projectLabel ? ` - ${projectLabel}` : ''}`;
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (nav.share && nav.canShare?.({ files: [file] })) { try { await nav.share({ files: [file], title, text }); } catch (e) { if ((e as Error).name !== 'AbortError') throw e; } return; }
      savePdf(bytes, pdfName);
      if (email) { window.location.href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`${text}\n\nThe PDF "${pdfName}" was just saved to your downloads. Attach it to this message.`)}`;
        setMsg(`Saved ${pdfName} to your downloads and opened an email. Attach the file to send it.`); }
      else setMsg(`This browser can't open a share menu, so ${pdfName} was saved to your downloads.`);
    } catch (e) { setErr(errorText(e)); }
  }
  // Signature requests sent by email, and the email box itself
  const [mail, setMail] = useState<null | 'copy' | 'sign'>(null);
  const [requests, setRequests] = useState<SignReq[]>([]);
  const loadRequests = () => loadSignRequests(rec.id).then(setRequests, () => setRequests([]));
  useEffect(() => { loadRequests(); }, [rec.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function refresh() {
    const { data: row } = await supabase.from('form_records').select('*').eq('id', rec.id).maybeSingle();
    if (row) setRec(row as FormRecord); loadRequests();
  }
  async function voidIt() {
    const reason = window.prompt('Reason for voiding this form?'); if (!reason) return;
    const { data: row, error } = await supabase.rpc('void_form', { p_record: rec.id, p_reason: reason });
    if (error) setErr(errorText(error)); else setRec(row as FormRecord);
  }
  async function remove() {
    const { error, count } = await supabase.from('form_records').delete({ count: 'exact' }).eq('id', rec.id);
    if (error || !count) setErr(error ? errorText(error) : 'Only the author or a manager can delete a draft.'); else onBack();
  }
  const sigOf = (id: string) => rec.signatures.find((s) => s.field === id);
  const canSignField = (f: FormField) => !locked && (canWrite(myRole) || !!f.witness || f.type === 'hold_point');
  const box = (f: FormField) => <FieldBox key={f.id} f={f} v={data[f.id]} set={(v) => set(f.id, v)} disabled={!editable}
    sig={sigOf(f.id)} names={names} canSign={canSignField(f)} onSign={() => setSigning(f)}
    ctx={{ orgId: rec.org_id, projectId: rec.project_id, recordId: rec.id, by: session ? names.get(session.user.id) : undefined }} />;
  const needSigs = fields.filter((f) => (f.type === 'signature' || f.type === 'hold_point') && f.required !== false && !sigOf(f.id));

  return (
    <div className="pm frm">
      <header className="pm-head">
        <div><button className="pm-crumb link" onClick={onBack}>← Forms</button>
          <h1>{rec.template_name} <span className="mono">{rec.number}</span></h1>
          <span className="small muted">{projectLabel ?? 'Company-wide'} · {rec.record_date} · form v{rec.template_version}</span></div>
        <div className="row">
          <Status s={rec.status === 'submitted' ? 'Waiting for sign-off' : rec.status === 'locked' ? 'Locked' : rec.status === 'void' ? 'Void' : 'Draft'} />
          {ev.result !== 'n/a' && <span className={`pm-status pm-status--${ev.result === 'pass' ? 'good' : 'bad'}`}>{ev.result.toUpperCase()}</span>}
          <button className="btn" onClick={preview}>{locked ? 'View PDF' : 'Preview PDF'}</button>
          <button className="btn" onClick={printPdf}>Print</button>
          <button className="btn" onClick={() => sharePdf(false)}>Share</button>
          <button className="btn" onClick={() => setMail('copy')}>Email</button>
          {!locked && canWrite(myRole) && needSigs.length > 0 && <button className="btn" onClick={() => setMail('sign')}>Request signature</button>}
          {!locked && canWrite(myRole) && <button className="btn primary" onClick={lock} disabled={needSigs.length > 0 || !!ev.missing.length}
            title={needSigs.length ? `Needs: ${needSigs.map((f) => f.label).join(', ')}` : ''}>Lock and file</button>}
          {rec.status === 'locked' && rec.document_id && rec.project_id && <Link className="btn" to={`/org/${rec.org_id}/projects/${rec.project_id}/documents?open=${rec.document_id}`}>Open signed PDF</Link>}
          {rec.status === 'draft' && canWrite(myRole) && <button className="btn danger" onClick={remove}>Delete draft</button>}
          {rec.status === 'locked' && canManage(myRole) && <button className="btn danger" onClick={voidIt}>Void</button>}
        </div>
      </header>
      {err && <p className="error">{err}</p>}{msg && <p className="info">{msg}</p>}{saving && <p className="small muted">{saving}</p>}
      {rec.status === 'void' && <p className="warn-text">Void: {rec.void_reason}</p>}
      {requests.some((q) => q.status !== 'cancelled') && (
        <div className="card frm-req"><div className="row between"><b>Signature requests</b><button type="button" className="btn sm" onClick={refresh}>Refresh</button></div>
          <ul>{requests.filter((q) => q.status !== 'cancelled').map((q) => (
            <li key={q.id}><Status s={q.status === 'signed' ? 'Signed' : new Date(q.expires_at) < new Date() ? 'Expired' : 'Waiting'} />
              <span><b>{q.field_label}</b>: {q.signer_name} ({q.signer_email})</span>
              <span className="small muted">{q.status === 'signed' ? `signed ${new Date(q.signed_at ?? '').toLocaleString()}` : q.emailed_at ? `emailed ${new Date(q.emailed_at).toLocaleString()}` : 'link made, not emailed'}</span>
              {q.status === 'pending' && canWrite(myRole) && <button type="button" className="link danger" onClick={() => cancelSignRequest(q.id).then(loadRequests, (e) => setErr(errorText(e)))}>Cancel</button>}</li>))}</ul>
        </div>)}
      {mail && <MailBox mode={mail} rec={rec} lines={needSigs} pdfBytes={pdfBytes} pdfName={pdfName} onClose={() => setMail(null)}
        onSent={(m) => { setMail(null); setMsg(m); loadRequests(); }} onFallback={() => { setMail(null); sharePdf(true); }} />}
      {(ev.fails.length > 0 || ev.missing.length > 0) && !locked && (
        <div className="card frm-check">
          {ev.fails.length > 0 && <><b className="error">Outside acceptance</b><ul>{ev.fails.map((f) => <li key={f}>{f}</li>)}</ul></>}
          {ev.missing.length > 0 && <><b>Still to fill in</b><ul>{ev.missing.map((f) => <li key={f}>{f}</li>)}</ul></>}
        </div>)}
      <div className="frm-view" role="group" aria-label="How to fill in this form">
        <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>Field list</button>
        <button type="button" aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>Form view</button>
      </div>
      {view === 'sheet' ? (
        <FormSheet rec={rec} data={data} set={set} disabled={!editable} orgName={orgName} projectLabel={projectLabel}
          subtitle={rec.template_source === 'library' ? libraryForm(rec.template_key)?.description : undefined}
          sigOf={sigOf} canSign={canSignField} onSign={setSigning}
          photos={fields.some((f) => f.type === 'photo') ? <div className="card frm-grid">{fields.filter((f) => f.type === 'photo').map(box)}</div> : null} />
      ) : <div className="card frm-grid">{fields.map(box)}</div>}
      {signing && session && <SignBox f={signing} defaultName={names.get(session.user.id) ?? ''} onClose={() => setSigning(null)} onSign={(n) => { sign(signing, n); setSigning(null); }} />}
    </div>
  );
}

export function FieldBox({ f, v, set, disabled, sig, names, canSign, onSign, ctx }: { f: FormField; v: unknown; set: (v: unknown) => void; disabled: boolean;
  sig?: { name: string; at: string; user_id: string; aal?: string }; names: Map<string, string>; canSign: boolean; onSign: () => void;
  /** Where photos are stored: the form's company, project and record. Without a project, a photo is kept small inside the form. */
  ctx?: { orgId: string; projectId: string | null; recordId: string; by?: string } }) {
  const cls = `frm-f ${f.width === 'half' ? 'frm-f--half' : ''}`;
  const lab = <span className="frm-label">{f.label}{f.required && f.type !== 'section' ? <i className="req"> *</i> : null}{f.unit ? <span className="muted"> ({f.unit})</span> : null}</span>;
  const help = (f.help || f.min != null || f.max != null) && <span className="small muted">{f.help ?? ''}{(f.min != null || f.max != null) ? ` Acceptance: ${f.min ?? '—'} to ${f.max ?? '—'}${f.unit ? ' ' + f.unit : ''}` : ''}</span>;
  switch (f.type) {
    case 'section': return <h3 className="frm-section">{f.label}</h3>;
    case 'textarea': return <label className={cls}>{lab}<textarea rows={3} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />{help}</label>;
    case 'number': {
      const n = v === '' || v == null ? NaN : Number(v), bad = !isNaN(n) && ((f.min != null && n < f.min) || (f.max != null && n > f.max));
      return <label className={cls}>{lab}<input inputMode="decimal" className={bad ? 'frm-bad' : ''} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />{help}</label>;
    }
    case 'date': case 'time': return <label className={cls}>{lab}<input type={f.type} value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />{help}</label>;
    case 'passfail': return (
      <div className={cls}>{lab}<div className="row">{(['pass', 'fail', 'na'] as const).map((o) => (
        <button key={o} type="button" disabled={disabled} className={`pf ${v === o ? 'on' : ''} ${o === 'fail' ? 'fail' : ''}`} onClick={() => set(v === o ? '' : o)}>{o === 'na' ? 'N/A' : o === 'pass' ? 'Pass' : 'Fail'}</button>))}</div>{help}</div>);
    case 'yesno': return (
      <div className={cls}>{lab}<div className="row">{(['yes', 'no'] as const).map((o) => (
        <button key={o} type="button" disabled={disabled} className={`pf ${v === o ? 'on' : ''} ${o === 'no' ? 'fail' : ''}`} onClick={() => set(v === o ? '' : o)}>{o === 'yes' ? 'Yes' : 'No'}</button>))}</div>{help}</div>);
    case 'picklist': return <label className={cls}>{lab}<select value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)}><option value="">—</option>{(f.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>{help}</label>;
    case 'multi': { const list = Array.isArray(v) ? (v as string[]) : v ? [String(v)] : [];
      return (<div className="frm-f" role="group" aria-label={f.label}>{lab}<div className="frm-multi">{(f.options ?? []).map((o) => (
        <label key={o} className="check"><input type="checkbox" checked={ticked(v, o)} disabled={disabled} onChange={(e) => set(e.target.checked ? [...list, o] : list.filter((x) => x !== o))} /> {o}</label>))}</div>{help}</div>); }
    case 'checkbox': return <label className={`${cls} check`}><input type="checkbox" checked={!!v} disabled={disabled} onChange={(e) => set(e.target.checked)} /> {f.label}</label>;
    case 'table': case 'people': {
      const cols = f.type === 'people' ? ['Name', 'Company / craft'] : (f.columns ?? ['Item']);
      const fixed = f.type === 'table' && !!f.rows?.length;
      const rows = fixed ? fixedRows(f, v) : ((v as string[][] | undefined) ?? []);
      const view = rows.length ? rows : [cols.map(() => '')];
      const upd = (i: number, j: number, val: string) => { const r = view.map((x) => [...x]); r[i][j] = val; set(r); };
      return (
        <div className="frm-f">{lab}
          <table className="frm-table"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
            <tbody>{view.map((r, i) => <tr key={i}>{cols.map((_, j) => <td key={j}><input value={r[j] ?? ''} disabled={disabled} readOnly={fixed && j === 0} onChange={(e) => upd(i, j, e.target.value)} /></td>)}
              <td>{!disabled && !fixed && view.length > 1 && <button type="button" className="btn sm" onClick={() => set(view.filter((_, k) => k !== i))}>✕</button>}</td></tr>)}</tbody></table>
          {!disabled && !fixed && <button type="button" className="btn sm" onClick={() => set([...view, cols.map(() => '')])}>Add row</button>}{help}</div>);
    }
    case 'photo': if (ctx?.projectId) return (
      <div className="frm-f">
        {typeof v === 'string' && v.startsWith('data:image') && <img src={v} alt={f.label} className="frm-photo" />}
        <Photos label={f.label} value={asPhotos(v)} onChange={(x) => set(x)} orgId={ctx.orgId} projectId={ctx.projectId} recordId={ctx.recordId} by={ctx.by} disabled={disabled} />{help}</div>);
      return (
      <div className={cls}>{lab}
        {typeof v === 'string' && v.startsWith('data:image') && <img src={v} alt={f.label} className="frm-photo" />}
        {!disabled && <input type="file" accept="image/*" capture="environment" onChange={async (e) => { const file = e.target.files?.[0]; if (file) set(await shrink(file)); }} />}{help}</div>);
    case 'signature': case 'hold_point': return (
      <div className={`${cls} frm-sig`}>{lab}
        {sig ? <div><span className="frm-signed">{sig.name}</span><span className="small muted"> · {new Date(sig.at).toLocaleString()}{sig.aal === 'aal2' ? ' · MFA' : ''}{names.get(sig.user_id) && names.get(sig.user_id) !== sig.name ? ` · ${names.get(sig.user_id)}` : ''}</span></div>
          : <span className="small muted">{f.type === 'hold_point' ? 'Hold point — released by someone other than the person who filled the form.' : f.witness ? 'Witness signature (client or third party may sign).' : 'Not signed'}</span>}
        {canSign && <button type="button" className="btn sm" onClick={onSign}>{sig ? 'Sign again' : f.type === 'hold_point' ? 'Release' : 'Sign'}</button>}</div>);
    default: return <label className={cls}>{lab}<input value={String(v ?? '')} disabled={disabled} onChange={(e) => set(e.target.value)} />{help}</label>;
  }
}

/** Email a copy of the form, or ask someone outside Draco to sign one of its lines. */
function MailBox({ mode, rec, lines, pdfBytes, pdfName, onClose, onSent, onFallback }: { mode: 'copy' | 'sign'; rec: FormRecord; lines: FormField[]; pdfBytes: () => Promise<Uint8Array<ArrayBuffer>>; pdfName: string;
  onClose: () => void; onSent: (msg: string) => void; onFallback: () => void }) {
  const [to, setTo] = useState(''); const [name, setName] = useState(''); const [field, setField] = useState(lines[0]?.id ?? ''); const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [link, setLink] = useState('');
  const sign = mode === 'sign';
  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    const list = parseEmails(to); const badAddr = list.find((x) => !EMAIL_RE.test(x));
    if (!list.length || badAddr) { setErr(badAddr ? `"${badAddr}" is not an email address.` : 'Enter an email address.'); return; }
    if (sign && (list.length !== 1 || name.trim().length < 2 || !field)) { setErr('A signature request goes to one person: give their name and one email address.'); return; }
    let made: { id: string; token: string; link: string } | null = null;
    try {
      setBusy('Building the PDF…'); const pdf = await pdfBytes();
      if (sign) { setBusy('Making the signing link…'); made = await createSignRequest(rec.id, field, name.trim(), list[0]!, message.trim()); setLink(made.link); }
      setBusy('Sending…');
      await sendFormEmail({ record: rec.id, to: list, message: message.trim(), pdf, filename: pdfName, request: made?.id, token: made?.token });
      onSent(sign ? `Signature request emailed to ${list[0]}. You will see it here when they sign.` : `Emailed to ${list.join(', ')}.`);
    } catch (x) {
      setBusy('');
      if (x instanceof MailNotSetUp) { if (!sign) { onFallback(); return; }
        setErr('Draco cannot send email yet (the mail service is not set up). The signing link below still works: copy it and send it to the signer yourself.'); return; }
      setErr(errorText(x));
    }
  }
  return (
    <Modal title={sign ? 'Request a signature' : `Email ${rec.template_name} ${rec.number}`} onClose={onClose}>
      <form className="pm-form" onSubmit={send}>
        {sign && <label className="w12">Line to sign<select value={field} onChange={(e) => setField(e.target.value)}>{lines.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>}
        {sign && <label className="w12">Signer's name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label>}
        <label className="w12">{sign ? "Signer's email" : 'To (separate several addresses with commas)'}<input type={sign ? 'email' : 'text'} value={to} onChange={(e) => setTo(e.target.value)} required autoComplete="email" /></label>
        <label className="w12">Message (optional)<textarea rows={3} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} /></label>
        <p className="w12 small muted">{sign ? 'They get an email with a private link. It shows this form read-only and lets them sign that one line by typing their name; no Draco account needed. The link lasts 14 days. Changing the form afterwards clears signatures.'
          : 'The form goes as a PDF attachment. Replies come to your email address.'}</p>
        {link && <label className="w12">Signing link<input readOnly value={link} onFocus={(e) => e.target.select()} /></label>}
        {err && <p className="w12 error">{err}</p>}
        <div className="w12 row"><button className="btn primary" disabled={!!busy || (sign && !!link && !!err)}>{busy || (sign ? 'Send request' : 'Send')}</button><button type="button" className="btn" onClick={onClose}>{link ? 'Close' : 'Cancel'}</button></div>
      </form>
    </Modal>);
}

function SignBox({ f, defaultName, onClose, onSign }: { f: FormField; defaultName: string; onClose: () => void; onSign: (n: string) => void }) {
  const [n, setN] = useState(defaultName); const [ok, setOk] = useState(false);
  return (
    <Modal title={f.type === 'hold_point' ? `Release hold point — ${f.label}` : `Sign — ${f.label}`} onClose={onClose}>
      <form className="pm-form" onSubmit={(e) => { e.preventDefault(); if (ok && n.trim().length > 1) onSign(n.trim()); }}>
        <label className="w12">Type your full name<input autoFocus value={n} onChange={(e) => setN(e.target.value)} /></label>
        <label className="w12 check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I reviewed this form and agree my typed name is my signature.</label>
        <p className="small muted w12">Your signature is recorded with your Draco account, the time, your role on the project and whether you signed in with MFA.</p>
        <div className="w12 row"><button className="btn primary" disabled={!ok || n.trim().length < 2}>Sign</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file); const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.6);
}
