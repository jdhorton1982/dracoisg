// Lab results: make upload links for testing labs, review what they send,
// accept or reject it, and file accepted reports into the project's documents.
import { useCallback, useEffect, useState } from 'react';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { uploadRevision } from '../lib/docs';
import { LAB_TESTS, fileSize, labLinkUrl, type LabLink, type LabSubmission } from '../lib/lab';
import { Modal } from '../components/PmParts';

interface Proj { id: string; name: string; number: string | null }
const STATUS: Record<string, string> = { pending: 'Waiting for review', accepted: 'Accepted', rejected: 'Rejected' };
const tone = (s: string) => (s === 'accepted' ? 'good' : s === 'rejected' ? 'bad' : 'open');

export function LabResults({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  const manager = myRole === 'owner' || myRole === 'admin' || myRole === 'manager';
  const [tab, setTab] = useState<'queue' | 'all' | 'links'>('queue');
  const [subs, setSubs] = useState<LabSubmission[]>([]); const [links, setLinks] = useState<LabLink[]>([]); const [projects, setProjects] = useState<Proj[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [open, setOpen] = useState<LabSubmission | null>(null); const [making, setMaking] = useState(false);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [s, l, p, n] = await Promise.all([
      supabase.from('lab_submissions').select('*').eq('org_id', orgId).order('created_at', { ascending: false }).limit(500),
      manager ? supabase.from('lab_upload_links').select('id, org_id, project_id, lab_name, lab_email, project_label, test_types, created_at, expires_at, revoked_at, last_used_at, submission_count')
        .eq('org_id', orgId).order('created_at', { ascending: false }) : Promise.resolve({ data: [] as LabLink[], error: null }),
      supabase.from('projects').select('id, name, number').eq('org_id', orgId).order('name'),
      supabase.rpc('org_member_names', { p_org: orgId }),
    ]);
    if (s.error) setErr(errorText(s.error)); else setSubs(s.data as LabSubmission[]);
    setLinks((l.data as LabLink[]) ?? []); setProjects((p.data as Proj[]) ?? []);
    setNames(new Map(((n.data as { user_id: string; name: string }[]) ?? []).map((x) => [x.user_id, x.name])));
  }, [orgId, manager]);
  useEffect(() => { load(); }, [load]);

  const pending = subs.filter((s) => s.status === 'pending');
  const list = tab === 'queue' ? pending : subs;

  async function revoke(l: LabLink) {
    if (!window.confirm(`Turn off the link for ${l.lab_name}? They won't be able to send anything more on it.`)) return;
    const { error } = await supabase.rpc('revoke_lab_upload_link', { p_link: l.id });
    if (error) setErr(errorText(error)); else { setMsg(`Link for ${l.lab_name} turned off.`); load(); }
  }

  return (
    <div className="pm-page">
      <header className="pm-head">
        <div><span className="pm-crumb">{orgName}</span><h1>Lab results</h1>
          <p className="muted small">Testing labs send results through a link — no Draco login. Review them here, then file accepted reports in the project's documents.</p></div>
        {manager && <button className="btn primary" onClick={() => setMaking(true)}>New lab link</button>}
      </header>
      {err && <p className="error">{err} <button className="btn sm" onClick={() => setErr('')}>✕</button></p>}
      {msg && <p className="info">{msg} <button className="btn sm" onClick={() => setMsg('')}>✕</button></p>}
      <div className="seg" style={{ margin: '8px 0' }}>
        <button aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>To review ({pending.length})</button>
        <button aria-selected={tab === 'all'} onClick={() => setTab('all')}>All results ({subs.length})</button>
        {manager && <button aria-selected={tab === 'links'} onClick={() => setTab('links')}>Links ({links.filter((l) => !l.revoked_at && new Date(l.expires_at) > new Date()).length} live)</button>}
      </div>
      {tab !== 'links' && <div className="pm-table card"><table>
        <thead><tr><th>Received</th><th>Lab</th><th>Project</th><th>Test</th><th>Report no.</th><th>Result</th><th>Status</th><th /></tr></thead>
        <tbody>{list.map((s) => (
          <tr key={s.id}>
            <td className="small">{new Date(s.completed_at ?? s.created_at).toLocaleString()}</td>
            <td>{s.lab_name}<br /><span className="small muted">{s.submitted_by_name}</span></td>
            <td>{s.project_label}</td>
            <td>{s.test_type}<br /><span className="small muted">tested {s.test_date}</span></td>
            <td>{s.reference ?? ''}</td>
            <td>{s.passed == null ? <span className="muted">—</span> : <span className={`pm-status pm-status--${s.passed ? 'good' : 'bad'}`}>{s.passed ? 'Pass' : 'Fail'}</span>}</td>
            <td><span className={`pm-status pm-status--${tone(s.status)}`}>{STATUS[s.status] ?? s.status}</span>{s.document_id && <><br /><span className="small muted">Filed</span></>}</td>
            <td><button className="btn sm" onClick={() => setOpen(s)}>Open</button></td>
          </tr>))}
          {!list.length && <tr><td colSpan={8} className="muted">{tab === 'queue' ? 'Nothing waiting for review.' : 'No results yet.'}{manager && !links.length ? ' Make a lab link to start.' : ''}</td></tr>}
        </tbody></table></div>}
      {tab === 'links' && <div className="pm-table card"><table>
        <thead><tr><th>Lab</th><th>Project</th><th>Tests</th><th>Sent</th><th>Good until</th><th /></tr></thead>
        <tbody>{links.map((l) => { const live = !l.revoked_at && new Date(l.expires_at) > new Date(); return (
          <tr key={l.id}>
            <td>{l.lab_name}<br /><span className="small muted">{l.lab_email ?? ''}</span></td><td>{l.project_label}</td>
            <td className="small">{l.test_types.length ? l.test_types.join(', ') : 'Any'}</td>
            <td>{l.submission_count}{l.last_used_at && <><br /><span className="small muted">last {new Date(l.last_used_at).toLocaleDateString()}</span></>}</td>
            <td>{live ? new Date(l.expires_at).toLocaleDateString() : <span className="pm-status pm-status--bad">{l.revoked_at ? 'Turned off' : 'Expired'}</span>}</td>
            <td>{live && <button className="btn sm danger" onClick={() => revoke(l)}>Turn off</button>}</td>
          </tr>); })}
          {!links.length && <tr><td colSpan={6} className="muted">No links yet.</td></tr>}
        </tbody></table></div>}
      {making && <NewLink orgId={orgId} orgName={orgName} projects={projects} onClose={() => setMaking(false)} onMade={() => load()} />}
      {open && <Review sub={open} manager={manager} orgId={orgId} names={names} onClose={() => setOpen(null)}
        onChanged={(s, m) => { setOpen(s); setMsg(m); load(); }} />}
    </div>
  );
}

function NewLink({ orgId, orgName, projects, onClose, onMade }: { orgId: string; orgName: string; projects: Proj[]; onClose: () => void; onMade: () => void }) {
  const [f, setF] = useState({ lab: '', email: '', project: projects[0]?.id ?? '', label: '', days: 90 });
  const [tests, setTests] = useState<string[]>([]); const [made, setMade] = useState<string | null>(null);
  const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (!f.project && f.label.trim().length < 2) { setErr('Pick a project or type what the link is for.'); return; }
    const { data, error } = await supabase.rpc('create_lab_upload_link', { p_org: orgId, p_lab_name: f.lab, p_project_label: f.label, p_test_types: tests,
      p_lab_email: f.email || null, p_days: f.days, p_project: f.project || null });
    if (error) { setErr(errorText(error)); return; }
    const row = (Array.isArray(data) ? data[0] : data) as { token: string };
    setMade(labLinkUrl(row.token)); onMade();
  }
  if (made) {
    const subject = `${orgName}: where to send test results`;
    const body = `Please send test results for this job through this link. No account is needed.\n\n${made}\n\nThe link is for your lab only.`;
    return (
      <Modal title="Lab link ready" onClose={onClose}>
        <div className="pm-form">
          <p className="w12">Send this to <b>{f.lab}</b>. <b>It is shown only once</b> — Draco keeps a scrambled copy and can't show it again. If it's lost, turn it off and make a new one.</p>
          <input className="w12" readOnly value={made} onFocus={(e) => e.target.select()} aria-label="Lab link" />
          <div className="w12 row">
            <button className="btn primary" onClick={() => { navigator.clipboard?.writeText(made).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy link'}</button>
            {f.email && <a className="btn" href={`mailto:${encodeURIComponent(f.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>Email it</a>}
            <button className="btn" onClick={onClose}>Done</button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="New lab link" onClose={onClose}>
      <form className="pm-form" onSubmit={go}>
        <label className="w6">Lab name<input autoFocus required minLength={2} value={f.lab} onChange={(e) => setF({ ...f, lab: e.target.value })} placeholder="e.g. Terracon – Fort Worth" /></label>
        <label className="w6">Lab email (optional)<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="w6">Project<select value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })}>
          <option value="">No project — type below</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.number ? `${p.number} · ` : ''}{p.name}</option>)}</select></label>
        <label className="w6">{f.project ? 'Label (optional)' : 'What the link is for'}<input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder={f.project ? 'Defaults to the project name' : 'e.g. Yard expansion'} /></label>
        <fieldset className="w12 lab-tests"><legend>Tests this lab sends (none ticked = any)</legend>
          {LAB_TESTS.map((t) => <label key={t} className="vw-check small"><input type="checkbox" checked={tests.includes(t)} onChange={(e) => setTests(e.target.checked ? [...tests, t] : tests.filter((x) => x !== t))} /> {t}</label>)}
        </fieldset>
        <label className="w4">Link lasts<select value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })}>
          {[30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary">Make link</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function Review({ sub, manager, orgId, names, onClose, onChanged }: {
  sub: LabSubmission; manager: boolean; orgId: string; names: Map<string, string>; onClose: () => void; onChanged: (s: LabSubmission, m: string) => void;
}) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  async function view(path: string) {
    const { data, error } = await supabase.storage.from('lab-uploads').createSignedUrl(path, 600);
    if (error || !data) { setErr(error ? errorText(error) : 'Could not open the file.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }
  async function review(accept: boolean) {
    setErr('');
    const { data, error } = await supabase.rpc('review_lab_submission', { p_submission: sub.id, p_accept: accept, p_note: note || null });
    if (error) { setErr(errorText(error)); return; }
    onChanged(data as LabSubmission, accept ? 'Result accepted.' : 'Result rejected. The lab can send a corrected report on the same link.');
  }
  async function file() {
    if (!sub.project_id) return;
    setErr('');
    try {
      let first: string | null = null;
      for (let i = 0; i < sub.files.length; i++) {
        const f = sub.files[i]; setBusy(`Filing ${i + 1} of ${sub.files.length}…`);
        const dl = await supabase.storage.from('lab-uploads').download(f.path);
        if (dl.error || !dl.data) throw dl.error ?? new Error(`Could not read ${f.name}`);
        const title = `${sub.test_type}${sub.reference ? ` — ${sub.reference}` : ''} (${sub.lab_name})${sub.files.length > 1 ? ` ${i + 1} of ${sub.files.length}` : ''}`;
        const r = await uploadRevision({ orgId, projectId: sub.project_id, file: new Blob([dl.data], { type: f.type }), fileName: f.name, title,
          revision: '0', note: `Lab result tested ${sub.test_date}, sent by ${sub.submitted_by_name}`, docNumber: sub.reference ?? undefined, docType: 'report', discipline: 'testing' });
        first ??= r.document_id;
      }
      const { error } = await supabase.rpc('file_lab_submission', { p_submission: sub.id, p_document: first });
      if (error) throw error;
      onChanged({ ...sub, document_id: first }, `Filed in the project's documents (${sub.files.length} file${sub.files.length > 1 ? 's' : ''}).`);
    } catch (x) { setErr(errorText(x)); }
    setBusy('');
  }
  return (
    <Modal title={`${sub.test_type} — ${sub.lab_name}`} onClose={onClose} wide>
      <div className="pm-form">
        <dl className="w12 lab-dl">
          <dt>Project</dt><dd>{sub.project_label}</dd>
          <dt>Tested</dt><dd>{sub.test_date}</dd>
          <dt>Report no.</dt><dd>{sub.reference ?? '—'}</dd>
          <dt>Result</dt><dd>{sub.passed == null ? 'Not stated' : sub.passed ? 'Pass' : 'Fail'}{sub.result_summary ? ` · ${sub.result_summary}` : ''}</dd>
          <dt>Sent by</dt><dd>{sub.submitted_by_name}{sub.submitted_by_email ? ` · ${sub.submitted_by_email}` : ''} · {new Date(sub.completed_at ?? sub.created_at).toLocaleString()}</dd>
          {sub.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{sub.notes}</dd></>}
          <dt>Status</dt><dd>{STATUS[sub.status]}{sub.reviewed_at ? ` · ${names.get(sub.reviewed_by ?? '') ?? ''} ${new Date(sub.reviewed_at).toLocaleDateString()}` : ''}{sub.review_note ? ` · "${sub.review_note}"` : ''}</dd>
        </dl>
        <ul className="w12 lab-files">{sub.files.map((f) => <li key={f.path}><button className="btn sm" onClick={() => view(f.path)}>Open</button> {f.name} <span className="small muted">{fileSize(f.size)}</span></li>)}</ul>
        {err && <p className="error w12">{err}</p>}
        {manager && sub.status === 'pending' && <>
          <label className="w12">Review note (needed to reject)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Compaction below 95% at test 3 — retest after rework" /></label>
          <div className="w12 row"><button className="btn primary" onClick={() => review(true)}>Accept</button><button className="btn danger" onClick={() => review(false)}>Reject</button></div>
        </>}
        {manager && sub.status === 'accepted' && !sub.document_id && (sub.project_id
          ? <div className="w12 row"><button className="btn primary" onClick={file} disabled={!!busy}>{busy || "File in the project's documents"}</button></div>
          : <p className="small muted w12">This link isn't tied to a Draco project, so there's no document register to file it in.</p>)}
        {sub.document_id && <p className="small w12">Filed in the project's documents.</p>}
      </div>
    </Modal>
  );
}
