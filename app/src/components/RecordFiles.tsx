// Files attached to a project log record (RFI, submittal, change, daily report,
// punch item...). Each file is filed in the project's document register, so it
// can be opened, marked up and revised there, and linked to the record here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorText, supabase } from '../lib/supabase';
import { uploadRevision } from '../lib/docs';
import type { PmKind, PmRecord } from '../lib/pm';

interface FileRow { id: string; document_id: string; name: string; created_by: string | null; created_at: string }
const DOC_TYPE: Record<PmKind, string> = { submittal: 'submittal', rfi: 'correspondence', change: 'correspondence', transmittal: 'correspondence',
  daily: 'report', deficiency: 'photo', closeout: 'certificate' };

export function RecordFiles({ rec, label, canAdd, canManage, userId }: { rec: PmRecord; label: string; canAdd: boolean; canManage: boolean; userId: string }) {
  const { orgId } = useParams();
  const [rows, setRows] = useState<FileRow[]>([]); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('pm_record_files').select('id, document_id, name, created_by, created_at').eq('record_id', rec.id).order('created_at');
    setRows((data as FileRow[]) ?? []);
  }, [rec.id]);
  useEffect(() => { load(); }, [load]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr('');
    for (const [i, f] of [...files].entries()) {
      if (f.size > 50 * 1048576) { setErr(`${f.name} is over 50 MB.`); continue; }
      setBusy(`Attaching ${i + 1} of ${files.length}: ${f.name}`);
      try {
        const isImg = f.type.startsWith('image/');
        const r = await uploadRevision({ orgId: rec.org_id, projectId: rec.project_id, file: f, fileName: f.name,
          title: `${label} — ${f.name.replace(/\.[^.]+$/, '')}`, revision: '0', note: `Attached to ${label}`,
          docType: isImg ? 'photo' : DOC_TYPE[rec.kind] ?? 'other' });
        const { error } = await supabase.from('pm_record_files').insert({ org_id: rec.org_id, project_id: rec.project_id, record_id: rec.id,
          document_id: r.document_id, name: f.name.slice(0, 255), created_by: userId });
        if (error) throw error;
      } catch (x) { setErr(`${f.name}: ${errorText(x)}`); }
    }
    setBusy(''); load();
  }
  async function unlink(row: FileRow) {
    if (!window.confirm(`Take ${row.name} off ${label}? The file stays in the project's documents.`)) return;
    const { error } = await supabase.from('pm_record_files').delete().eq('id', row.id);
    if (error) setErr(errorText(error)); else load();
  }

  return (
    <div className="w12 pm-files">
      <div className="row between"><b>Attachments</b>
        {canAdd && <><button type="button" className="btn sm" onClick={() => input.current?.click()} disabled={!!busy}>Attach files</button>
          <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} aria-label="Attach files" /></>}</div>
      {busy && <p className="small muted">{busy}</p>}{err && <p className="small error">{err}</p>}
      {rows.length ? <ul>{rows.map((r) => (
        <li key={r.id}>
          <Link to={`/org/${orgId}/projects/${rec.project_id}/documents?open=${r.document_id}`}>{r.name}</Link>
          <span className="small muted"> · {new Date(r.created_at).toLocaleDateString()}</span>
          {(canManage || r.created_by === userId) && <button type="button" className="btn sm" onClick={() => unlink(r)} aria-label={`Remove ${r.name}`}>✕</button>}
        </li>))}</ul>
        : <p className="small muted">{canAdd ? 'No files yet. Photos, markups, letters and reports attach here and are kept in the project’s documents.' : 'No files.'}</p>}
    </div>
  );
}
