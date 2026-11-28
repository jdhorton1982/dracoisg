// The "Import documents" tab of an estimate: upload bid documents, see what was
// found in each, tick what to keep, and add it to the estimate. Nothing is added
// until the estimator presses the button, and nothing is saved until they Save.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText } from '../lib/supabase';
import type { Estimate } from '../lib/estimate';
import { ACCEPT, KIND_LABEL, canRead, fileToDocumentControl, loadImports, mergeIntoEstimate, readExisting, readUploaded, readerConfigured, uploadDocument,
  type FoundAssumption, type FoundLine, type ImportRow, type Picked } from '../lib/estimateImport';

interface Props {
  row: { id: string; org_id: string; project_id: string | null; status: string; name: string };
  est: Estimate;
  apply: (patch: Partial<Estimate>) => void;
}
interface Job { name: string; state: 'uploading' | 'reading' | 'done' | 'waiting' | 'failed'; error?: string }
const key = (imp: string, i: number) => `${imp}:${i}`;
const numOrNull = (s: string) => { const t = s.replace(/[$,\s]/g, ''); if (!t) return null; const n = parseFloat(t); return Number.isFinite(n) && n >= 0 ? n : null; };
const CONF: Record<FoundLine['confidence'], string> = { high: 'Stated', medium: 'Counted', low: 'Check' };

export function EstimateImport({ row, est, apply }: Props) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [edits, setEdits] = useState<Record<string, Partial<FoundLine>>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [notesOn, setNotesOn] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [filing, setFiling] = useState('');
  const [over, setOver] = useState(false);
  const busy = jobs.some((j) => j.state === 'reading' || j.state === 'uploading');
  const [reading, setReading] = useState('');

  const reload = useCallback(async () => {
    try { setRows(await loadImports(row.id)); } catch (e) { setErr(errorText(e)); setRows([]); }
  }, [row.id]);
  useEffect(() => { reload(); readerConfigured().then(setConfigured); }, [reload]);

  // A found line counts as already on the estimate when a line from the same file has the same description.
  const onEstimate = useMemo(() => new Set((est.lines ?? []).map((l) => `${l.pkg}|${l.desc}`)), [est.lines]);
  const lineOf = (r: ImportRow, i: number): FoundLine => ({ ...r.result!.lines[i], ...edits[key(r.id, i)] });
  const isAdded = (r: ImportRow, i: number) => onEstimate.has(`${r.file_name}|${lineOf(r, i).desc}`);
  // Until the estimator says otherwise: keep what the document states or what was counted, leave doubtful lines unticked.
  const isChecked = (r: ImportRow, i: number) => !isAdded(r, i) && (checked[key(r.id, i)] ?? r.result!.lines[i].confidence !== 'low');
  const haveNotes = useMemo(() => new Set((est.assumptions ?? []).map((a) => `${a.type}|${String(a.text).trim().toLowerCase()}`)), [est.assumptions]);
  const noteAdded = (r: ImportRow, i: number) => { const a = r.result!.assumptions[i]; return haveNotes.has(`${a.type}|${a.text.trim().toLowerCase()}`); };
  const noteOn = (r: ImportRow, i: number) => !noteAdded(r, i) && (notesOn[key(r.id, i)] ?? true);

  async function take(list: FileList | File[] | null) {
    const files = Array.from(list ?? []); if (!files.length) return;
    setErr(''); setMsg('');
    const bad = files.filter((f) => !canRead(f.name));
    if (bad.length) { setErr(`${bad.map((f) => f.name).join(', ')}: use PDF, image, Excel, CSV, Word or text files.`); return; }
    setJobs(files.map((f) => ({ name: f.name, state: 'uploading' })));
    const step = (i: number, patch: Partial<Job>) => setJobs((j) => j.map((x, k) => k === i ? { ...x, ...patch } : x));
    // One at a time: each is its own read, and a failure on one must not lose the others.
    for (const [i, f] of files.entries()) {
      try {
        const up = await uploadDocument(row, f);
        // With Draco's reader off the file simply waits on the estimate for the company's assistant.
        if (configured) { step(i, { state: 'reading' }); await readUploaded(row.id, up); step(i, { state: 'done' }); }
        else step(i, { state: 'waiting' });
      } catch (e) { step(i, { state: 'failed', error: errorText(e) }); }
      await reload();
    }
  }
  async function readNow(r: ImportRow) {
    setReading(r.id); setErr(''); setMsg('');
    try { await readExisting(r); } catch (e) { setErr(errorText(e)); }
    setReading(''); await reload();
  }

  function add(r: ImportRow) {
    const res = r.result!;
    const picked: Picked[] = res.lines.map((_, i) => i).filter((i) => isChecked(r, i)).map((i) => ({ ...lineOf(r, i), file: r.file_name }));
    const notes: (FoundAssumption & { file: string })[] = res.assumptions.filter((_, i) => noteOn(r, i)).map((a) => ({ ...a, file: r.file_name }));
    if (!picked.length && !notes.length) return;
    apply(mergeIntoEstimate(est, picked, notes));
    const blank = picked.filter((p) => p.qty === null).length;
    setMsg(`${picked.length} line${picked.length === 1 ? '' : 's'} added from ${r.file_name}.`
      + (blank ? ` ${blank} ha${blank === 1 ? 's' : 've'} no quantity yet.` : '')
      + ' Price them on the Detail tab, then Save.');
    setErr('');
  }

  async function fileWon() {
    if (!row.project_id || !rows) return;
    setFiling('Sending the bid documents to Document Control…'); setErr(''); setMsg('');
    const r = await fileToDocumentControl(row.org_id, row.project_id, row.name, rows.filter((x) => x.status === 'done' || x.status === 'uploaded'),
      (d, t) => setFiling(`Sending the bid documents to Document Control… ${d} of ${t}`));
    setFiling(''); await reload();
    if (r.failed.length) setErr(`Could not file: ${r.failed.join(', ')}.`);
    if (r.filed) setMsg(`${r.filed} document${r.filed === 1 ? '' : 's'} filed in Document Control.`);
  }

  const done = (rows ?? []).filter((r) => r.status === 'done' && r.result);
  const failed = (rows ?? []).filter((r) => r.status === 'failed');
  const waiting = (rows ?? []).filter((r) => r.status === 'uploaded');
  const unfiled = new Set([...done, ...waiting].filter((r) => !r.document_id && r.file_path).map((r) => r.file_path)).size;
  const stored = [...done, ...waiting].some((r) => r.file_path);
  const set = (r: ImportRow, i: number, patch: Partial<FoundLine>) => setEdits((e) => ({ ...e, [key(r.id, i)]: { ...e[key(r.id, i)], ...patch } }));
  const divName = (d: string) => est.divisions?.find((x) => x.div === d)?.name;

  return (
    <div className="stack">
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Bid documents</h3>
        <p className="muted small" style={{ margin: 0 }}>
          Upload the bid schedule, specifications, drawings and any vendor or subcontractor quotes. Draco reads each one and lists what it found
          to price. You choose what goes on the estimate; nothing is added until you say so. Quantities are taken only where the document
          gives them, and prices only from quotes.
        </p>
        {configured === false && (
          <p className="small" style={{ margin: 0 }}>
            Files you upload here are read by your own AI assistant. Connect it once under <Link to={`/org/${row.org_id}/connections`}>Connections</Link>,
            then ask it: <i>“Read the bid documents on the estimate {row.name} in Draco and submit a takeoff.”</i> What it finds shows up below for you to review.
          </p>
        )}
        <label className={`imp-drop ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy && configured !== null) take(e.dataTransfer.files); }}>
          <b>{busy ? 'Working…' : 'Choose files or drop them here'}</b>
          <span className="muted small">PDF, image, Excel, CSV, Word or text. PDFs up to 25 MB each; split larger sets by discipline.</span>
          <input type="file" multiple accept={ACCEPT} disabled={busy || configured === null}
            onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        </label>
        {jobs.length > 0 && (
          <ul className="imp-jobs" aria-live="polite">
            {jobs.map((j, i) => (
              <li key={i} className={j.state}>
                <span>{j.name}</span>
                <span className="small">{j.state === 'uploading' ? 'Uploading…' : j.state === 'reading' ? 'Reading… this can take a minute or two'
                  : j.state === 'done' ? 'Read' : j.state === 'waiting' ? 'Uploaded, waiting to be read' : j.error}</span>
              </li>
            ))}
          </ul>
        )}
        {msg && <p className="info" role="status">{msg}</p>}{err && <p className="error">{err}</p>}
      </div>

      {row.status === 'Won' && stored && (
        <div className="card row between">
          <span>
            {unfiled === 0 ? 'This bid was won and its documents are in Document Control.'
              : row.project_id ? `This bid was won. ${unfiled} bid document${unfiled === 1 ? ' is' : 's are'} not in Document Control yet.`
              : 'This bid was won, but the estimate is not on a project. Put it on a project to send its documents to Document Control.'}
          </span>
          {unfiled > 0 && row.project_id && <button className="btn primary" disabled={!!filing} onClick={fileWon}>{filing || 'Send to Document Control'}</button>}
        </div>
      )}

      {rows === null && <p className="muted">Loading…</p>}
      {rows !== null && !done.length && !failed.length && !waiting.length && !jobs.length && <p className="muted">No documents have been uploaded to this estimate yet.</p>}

      {waiting.length > 0 && (
        <div className="card stack">
          <div className="row between">
            <h4 className="imp-h" style={{ margin: 0 }}>Waiting to be read</h4>
            <button className="btn sm" onClick={reload}>Check for new readings</button>
          </div>
          <ul className="imp-jobs">{waiting.map((r) => (
            <li key={r.id}>
              <span>{r.file_name} <span className="muted small">· uploaded {new Date(r.created_at).toLocaleDateString()}</span></span>
              {configured ? <button className="btn sm" disabled={!!reading || busy} onClick={() => readNow(r)}>{reading === r.id ? 'Reading…' : 'Read now'}</button>
                : <span className="small muted">For your assistant</span>}
            </li>))}</ul>
        </div>
      )}

      {done.map((r, idx) => {
        const res = r.result!; const n = res.lines.filter((_, i) => isChecked(r, i)).length;
        const already = res.lines.filter((_, i) => isAdded(r, i)).length;
        const noteCount = res.assumptions.filter((_, i) => noteOn(r, i)).length;
        const p = res.project;
        return (
          <details key={r.id} className="card imp-doc" open={idx === 0}>
            <summary>
              <b>{r.file_name}</b>
              <span className="dr-badge">{KIND_LABEL[res.doc_kind]}</span>
              {r.source === 'assistant' && <span className="dr-badge dr-badge--pilot">Read by your assistant</span>}
              {r.document_id && <span className="dr-badge dr-badge--pick">In Document Control</span>}
              <span className="muted small">{res.lines.length} line{res.lines.length === 1 ? '' : 's'} found{already ? ` · ${already} on the estimate` : ''} · read {new Date(r.created_at).toLocaleDateString()}</span>
            </summary>
            <div className="stack">
              <p style={{ margin: 0 }}>{res.summary}{res.vendor ? ` From ${res.vendor}.` : ''}</p>
              {!r.file_path && <p className="muted small" style={{ margin: 0 }}>This file was given to your assistant directly, so the file itself is not stored in Draco. Upload it here if it should go to Document Control when the bid is won.</p>}
              {res.truncated && <p className="warn-text small">This document was too long to list in full. Lines near the end may be missing: split the file and read the rest.</p>}
              {(p.duration_days || p.gsf || p.bid_due || p.owner || p.location) && (
                <div className="imp-facts small">
                  {p.owner && <span>Owner: <b>{p.owner}</b></span>}
                  {p.location && <span>Location: <b>{p.location}</b></span>}
                  {p.bid_due && <span>Bid due: <b>{p.bid_due}</b></span>}
                  {!!p.duration_days && <span>Duration: <b>{p.duration_days} days</b>{' '}
                    {est.gc?.durationDays !== p.duration_days && <button className="btn sm" onClick={() => apply({ gc: { ...est.gc, durationDays: p.duration_days! } })}>Use on the estimate</button>}</span>}
                  {!!p.gsf && <span>Area: <b>{p.gsf.toLocaleString()} GSF</b>{' '}
                    {Number(est.inputs?.gsf) !== p.gsf && <button className="btn sm" onClick={() => apply({ inputs: { ...est.inputs, gsf: p.gsf } })}>Use on the estimate</button>}</span>}
                </div>
              )}

              {res.lines.length > 0 && (
                <div className="pm-table imp-table"><table>
                  <thead><tr>
                    <th><span className="sr-only">Add</span></th><th>Division</th><th>Description</th><th className="num">Qty</th><th>Unit</th>
                    <th className="num">Mat / unit</th><th className="num">Sub / unit</th><th>From the document</th>
                  </tr></thead>
                  <tbody>{res.lines.map((_, i) => {
                    const l = lineOf(r, i); const added = isAdded(r, i);
                    return (
                      <tr key={i} className={added ? 'added' : ''}>
                        <td><input type="checkbox" aria-label={`Add: ${l.desc}`} checked={isChecked(r, i)} disabled={added}
                          onChange={(e) => setChecked((c) => ({ ...c, [key(r.id, i)]: e.target.checked }))} /></td>
                        <td>
                          <select aria-label="Division" value={l.div} disabled={added} onChange={(e) => set(r, i, { div: e.target.value })}>
                            {!est.divisions?.some((d) => d.div === l.div) && <option value={l.div}>{l.div} {l.div_name || 'New division'}</option>}
                            {est.divisions?.map((d) => <option key={d.div} value={d.div}>{d.div} {d.name}</option>)}
                          </select>
                          {!divName(l.div) && <div className="small muted">New division</div>}
                        </td>
                        <td><textarea aria-label="Description" rows={2} value={l.desc} disabled={added} onChange={(e) => set(r, i, { desc: e.target.value })} />
                          {l.note && <div className="small muted">{l.note}</div>}</td>
                        <td className="num"><input className={`pm-hr pm-hr--w ${l.qty === null ? 'imp-missing' : ''}`} aria-label="Quantity" inputMode="decimal" disabled={added}
                          placeholder="needed" value={l.qty ?? ''} onChange={(e) => set(r, i, { qty: numOrNull(e.target.value) })} /></td>
                        <td><input className="pm-hr" aria-label="Unit" value={l.unit} disabled={added} onChange={(e) => set(r, i, { unit: e.target.value.toUpperCase().slice(0, 12) })} /></td>
                        <td className="num"><input className="pm-hr pm-hr--w" aria-label="Material price per unit" inputMode="decimal" disabled={added}
                          value={l.mat_unit ?? ''} onChange={(e) => set(r, i, { mat_unit: numOrNull(e.target.value) })} /></td>
                        <td className="num"><input className="pm-hr pm-hr--w" aria-label="Subcontract price per unit" inputMode="decimal" disabled={added}
                          value={l.sub_unit ?? ''} onChange={(e) => set(r, i, { sub_unit: numOrNull(e.target.value) })} /></td>
                        <td className="small">
                          {added ? <span className="dr-badge dr-badge--pick">On the estimate</span> : <span className={`imp-conf imp-conf--${l.confidence}`}>{CONF[l.confidence]}</span>}
                          <div>{l.source}</div>{l.quote && <div className="muted">“{l.quote}”</div>}
                        </td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
              )}

              {res.assumptions.length > 0 && (
                <div>
                  <h4 className="imp-h">Stated in the document</h4>
                  <ul className="imp-notes">{res.assumptions.map((a, i) => (
                    <li key={i}><label><input type="checkbox" checked={noteOn(r, i)} disabled={noteAdded(r, i)} onChange={(e) => setNotesOn((c) => ({ ...c, [key(r.id, i)]: e.target.checked }))} />
                      <span><b>{a.type}{a.topic ? ` · ${a.topic}` : ''}:</b> {a.text}{noteAdded(r, i) && <span className="muted"> (on the estimate)</span>}</span></label></li>))}</ul>
                </div>
              )}
              {res.questions.length > 0 && (
                <div>
                  <h4 className="imp-h">Check before you price</h4>
                  <ul className="imp-questions">{res.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                </div>
              )}
              <div className="row">
                <button className="btn primary" disabled={!n && !noteCount} onClick={() => add(r)}>
                  {n ? `Add ${n} line${n === 1 ? '' : 's'} to the estimate` : noteCount ? 'Add the notes to the estimate' : 'Nothing ticked'}
                </button>
                {n > 0 && noteCount > 0 && <span className="muted small">and {noteCount} note{noteCount === 1 ? '' : 's'}</span>}
              </div>
            </div>
          </details>
        );
      })}

      {failed.length > 0 && (
        <div className="card stack">
          <h4 className="imp-h">Could not be read</h4>
          <ul className="imp-questions">{failed.map((r) => <li key={r.id}><b>{r.file_name}</b>: {r.error}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
