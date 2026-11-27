import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import type { Project } from '../lib/pm';
import { DOC_STATUS, DOC_TYPES, STATUS_LABEL, isImage, isPdf, nextRevisionLabel, uploadRevision, type Doc, type Revision } from '../lib/docs';
import { Modal, ProjectHeader, canManage, canWrite } from '../components/PmParts';
import { Viewer } from '../components/Viewer';

interface Discipline { key: string; name: string }

export function DocumentsPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const { session } = useAuth();
  const [qs, setQs] = useSearchParams();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [revs, setRevs] = useState<Revision[]>([]);
  const [disc, setDisc] = useState<Discipline[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [q, setQ] = useState(''); const [fDisc, setFDisc] = useState(''); const [fStatus, setFStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [revising, setRevising] = useState<Doc | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const open = qs.get('open');

  const load = useCallback(async () => {
    const { data: d } = await supabase.from('documents').select('*').eq('project_id', p.id).order('doc_number');
    const list = (d as Doc[]) ?? []; setDocs(list);
    if (list.length) {
      const { data: r } = await supabase.from('document_revisions').select('*').in('document_id', list.map((x) => x.id));
      setRevs((r as Revision[]) ?? []);
    } else setRevs([]);
  }, [p.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    supabase.from('disciplines').select('key,name').order('sort_order').then(({ data }) => setDisc((data as Discipline[]) ?? []));
    supabase.rpc('org_member_names', { p_org: p.org_id }).then(({ data }) =>
      setNames(new Map(((data ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name]))));
  }, [p.org_id]);

  const cur = (d: Doc) => revs.find((r) => r.id === d.current_revision_id);
  const shown = useMemo(() => (docs ?? []).filter((d) => (!fDisc || d.discipline === fDisc) && (!fStatus || d.status === fStatus)
    && (!q || `${d.doc_number ?? ''} ${d.title}`.toLowerCase().includes(q.toLowerCase()))), [docs, fDisc, fStatus, q]);
  const openDoc = docs?.find((d) => d.id === open);

  async function setStatus(d: Doc, s: string) {
    setErr('');
    const { error } = await supabase.rpc('set_document_status', { p_document: d.id, p_status: s });
    if (error) setErr(errorText(error)); else { setMsg(`${d.title}: ${STATUS_LABEL[s]}.`); load(); }
  }
  async function fileUrl(r: Revision) {
    const { data } = await supabase.storage.from('documents').createSignedUrl(r.storage_path, 300, { download: r.file_name });
    if (data?.signedUrl) window.location.href = data.signedUrl;
  }

  return (
    <div className="pm">
      <ProjectHeader p={p} title="Documents">
        {canWrite(myRole) && <button className="btn primary" onClick={() => setAdding(true)}>Add document</button>}
      </ProjectHeader>
      {err && <p className="error">{err}</p>}{msg && <p className="info">{msg}</p>}
      <div className="pm-toolbar">
        <input type="search" placeholder="Search number or title…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={fDisc} onChange={(e) => setFDisc(e.target.value)}><option value="">All disciplines</option>{disc.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}</select>
        <select value={fStatus} onChange={(e) => setFStatus(e.target.value)}><option value="">All statuses</option>{DOC_STATUS.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
        <span className="small muted">{shown.length} of {docs?.length ?? 0}</span>
      </div>
      {docs === null ? <p className="muted">Loading…</p> : !docs.length ? (
        <div className="card center"><p className="muted">No documents yet. Add drawings, specs, procedures and reports; each new revision supersedes the last and keeps the history.</p></div>
      ) : (
        <div className="pm-table card"><table>
          <thead><tr><th>Number</th><th>Title</th><th>Discipline</th><th>Type</th><th>Rev</th><th>Status</th><th>Updated</th><th /></tr></thead>
          <tbody>{shown.map((d) => { const r = cur(d); const viewable = r && (isPdf(r) || isImage(r)); return (
            <tr key={d.id} onClick={() => viewable ? setQs({ open: d.id }) : r && fileUrl(r)}>
              <td className="mono">{d.doc_number ?? '—'}</td><td><strong>{d.title}</strong>{r && <div className="small muted">{r.file_name}</div>}</td>
              <td>{disc.find((x) => x.key === d.discipline)?.name ?? '—'}</td><td className="small">{d.doc_type}</td>
              <td className="mono">{r?.revision ?? '—'}</td>
              <td onClick={(e) => e.stopPropagation()}>
                {canWrite(myRole) ? <select value={d.status} onChange={(e) => setStatus(d, e.target.value)}>
                  {DOC_STATUS.filter((s) => canManage(myRole) || ['draft', 'in_review', d.status].includes(s)).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
                  : STATUS_LABEL[d.status]}</td>
              <td className="small nowrap">{new Date(d.updated_at).toLocaleDateString()}</td>
              <td className="right nowrap" onClick={(e) => e.stopPropagation()}>
                {viewable && <button className="btn sm" onClick={() => setQs({ open: d.id })}>Open</button>}
                {canWrite(myRole) && <button className="btn sm" onClick={() => setRevising(d)}>New rev</button>}
              </td>
            </tr>); })}</tbody>
        </table></div>)}
      {adding && <AddDoc p={p} disc={disc} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); setMsg(m); load(); }} />}
      {revising && <NewRev doc={revising} current={cur(revising)} onClose={() => setRevising(null)} onDone={(m) => { setRevising(null); setMsg(m); load(); }} />}
      {openDoc && session && (
        <Viewer doc={openDoc} revisions={revs.filter((r) => r.document_id === openDoc.id)} canWrite={canWrite(myRole)} canManage={canManage(myRole)}
          userId={session.user.id} names={names} onClose={() => setQs({})} onRevised={load} />)}
    </div>
  );
}

function AddDoc({ p, disc, onClose, onDone }: { p: Project; disc: Discipline[]; onClose: () => void; onDone: (m: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [v, setV] = useState({ title: '', number: '', type: 'drawing', discipline: '', revision: '0' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault(); if (!file) return; setBusy(true); setErr('');
    try {
      await uploadRevision({ orgId: p.org_id, projectId: p.id, file, fileName: file.name, title: v.title || file.name.replace(/\.[^.]+$/, ''),
        revision: v.revision, docNumber: v.number || undefined, docType: v.type, discipline: v.discipline || undefined });
      onDone(`${v.title || file.name} added.`);
    } catch (e2) { setErr(errorText(e2)); setBusy(false); }
  }
  return (
    <Modal title="Add document" onClose={onClose}>
      <form className="pm-form" onSubmit={go}>
        <label className="w12">File (PDF, image or any file up to 250 MB)<input type="file" required onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !v.title) setV({ ...v, title: f.name.replace(/\.[^.]+$/, '') }); }} /></label>
        <label className="w8">Title<input required value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></label>
        <label className="w4">Document number<input value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} placeholder="P-201" /></label>
        <label className="w4">Type<select value={v.type} onChange={(e) => setV({ ...v, type: e.target.value })}>{DOC_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="w4">Discipline<select value={v.discipline} onChange={(e) => setV({ ...v, discipline: e.target.value })}><option value="">—</option>{disc.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}</select></label>
        <label className="w4">Revision<input value={v.revision} onChange={(e) => setV({ ...v, revision: e.target.value })} /></label>
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary" disabled={busy || !file}>{busy ? 'Uploading…' : 'Add'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function NewRev({ doc, current, onClose, onDone }: { doc: Doc; current?: Revision; onClose: () => void; onDone: (m: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [rev, setRev] = useState(nextRevisionLabel(current?.revision)); const [note, setNote] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault(); if (!file) return; setBusy(true); setErr('');
    try { await uploadRevision({ orgId: doc.org_id, documentId: doc.id, file, fileName: file.name, revision: rev, note }); onDone(`${doc.title} is now rev ${rev}.`); }
    catch (e2) { setErr(errorText(e2)); setBusy(false); }
  }
  return (
    <Modal title={`New revision — ${doc.title}`} onClose={onClose}>
      <form className="pm-form" onSubmit={go}>
        <label className="w12">File<input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="w3">Revision<input required value={rev} onChange={(e) => setRev(e.target.value)} /></label>
        <label className="w9">What changed<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reroute at grid C-4 per RFI 012" /></label>
        <p className="small muted w12">Current revision {current?.revision ?? '—'} is kept in the history and marked superseded. The document goes back to Draft until it's approved again.</p>
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary" disabled={busy || !file}>{busy ? 'Uploading…' : 'Upload revision'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}
