// The page a testing lab opens from its upload link. No Draco login: the link
// itself is the key, checked by the lab-upload server function on every step.
import { useEffect, useState } from 'react';
import { errorText, supabase } from '../lib/supabase';
import { LAB_TESTS, fileSize, labComplete, labInfo, labSubmit, type LabInfo } from '../lib/lab';
import { applyBrand } from '../lib/brand';

const OK = ['application/pdf', 'image/jpeg', 'image/png', 'text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
const today = () => new Date().toISOString().slice(0, 10);

export function LabUpload({ token }: { token: string }) {
  const [info, setInfo] = useState<LabInfo | null>(null); const [bad, setBad] = useState('');
  const [f, setF] = useState({ test_type: '', test_date: today(), reference: '', result_summary: '', passed: '' as '' | 'yes' | 'no', notes: '', name: '', email: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [done, setDone] = useState(false);

  useEffect(() => {
    document.title = 'Send test results';
    // Always the light look here (a lab's browser may have any Draco look saved), in the company's colours.
    const c = document.documentElement.classList; c.remove('theme-glass'); c.add('theme-frost');
    document.getElementById('draco-brand-style')?.remove();
    labInfo(token).then((i) => { setInfo(i); applyBrand(i.doc_colors ?? null, false); }, (e) => setBad(errorText(e)));
  }, [token]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const types = info?.test_types.length ? info.test_types : LAB_TESTS;

  function addFiles(list: FileList | null) {
    if (!list) return;
    const add = [...list].filter((x) => { if (!OK.includes(x.type)) { setErr(`${x.name}: send PDF, JPG, PNG, CSV or Excel files.`); return false; }
      if (x.size > 25 * 1048576) { setErr(`${x.name} is over 25 MB.`); return false; } return true; });
    setFiles((cur) => [...cur, ...add].slice(0, 10));
  }

  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (!f.test_type) { setErr('Pick the test type.'); return; }
    if (f.name.trim().length < 2) { setErr('Enter your name.'); return; }
    if (!files.length) { setErr('Attach the report (PDF, photo or spreadsheet).'); return; }
    try {
      setBusy('Sending…');
      const r = await labSubmit({ t: token, ...f, passed: f.passed === '' ? null : f.passed === 'yes', files: files.map((x) => ({ name: x.name, size: x.size, type: x.type })) });
      for (let i = 0; i < files.length; i++) {
        setBusy(`Uploading ${i + 1} of ${files.length}: ${files[i].name}`);
        const u = r.uploads[i];
        const up = await supabase.storage.from('lab-uploads').uploadToSignedUrl(u.path, u.token, files[i], { contentType: files[i].type });
        if (up.error) throw up.error;
      }
      setBusy('Finishing…');
      await labComplete(token, r.submission);
      setDone(true);
    } catch (x) { setErr(errorText(x)); }
    setBusy('');
  }

  return (
    <div className="lab-page">
      <div className="lab-card card">
        <div className="lab-brand"><img src="/draco-dragon-mark.png" alt="" /><span>Draco</span></div>
        {bad && <><h1>Link not valid</h1><p>{bad}</p></>}
        {!info && !bad && <p className="muted">Checking the link…</p>}
        {info && done && <>
          <h1>Results sent</h1>
          <p>Thank you. {info.company} has your {f.test_type.toLowerCase()} results for {info.project_label} and will review them.</p>
          <button className="btn" onClick={() => { setDone(false); setFiles([]); setF((x) => ({ ...x, reference: '', result_summary: '', passed: '', notes: '' })); }}>Send another</button>
        </>}
        {info && !done && <form className="pm-form" onSubmit={send}>
          <div className="w12"><h1>Send test results</h1>
            <p className="muted">For <b>{info.company}</b> · {info.project_label}<br />Lab: {info.lab_name} · link good until {new Date(info.expires_at).toLocaleDateString()}</p></div>
          <label className="w6">Test type<select value={f.test_type} onChange={set('test_type')} required><option value="">Pick one…</option>{types.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label className="w6">Test date<input type="date" value={f.test_date} onChange={set('test_date')} required max={today()} /></label>
          <label className="w6">Report / sample no.<input value={f.reference} onChange={set('reference')} maxLength={200} placeholder="e.g. CR-0142, Station 12+50, W-14" /></label>
          <label className="w6">Overall result<select value={f.passed} onChange={set('passed')}><option value="">Not stated</option><option value="yes">Pass</option><option value="no">Fail</option></select></label>
          <label className="w12">Result summary<input value={f.result_summary} onChange={set('result_summary')} maxLength={500} placeholder="e.g. 98.2% of max dry density, spec 95%" /></label>
          <label className="w12">Notes<textarea rows={3} value={f.notes} onChange={set('notes')} maxLength={2000} /></label>
          <div className="w12 lab-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
            <p><b>Reports</b> — PDF, photos, CSV or Excel, up to 10 files, 25 MB each.</p>
            <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.csv,.xls,.xlsx" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} aria-label="Attach reports" />
            {files.length > 0 && <ul>{files.map((x, i) => <li key={i}>{x.name} <span className="muted small">{fileSize(x.size)}</span> <button type="button" className="btn sm" onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>Remove</button></li>)}</ul>}
          </div>
          <label className="w6">Your name<input value={f.name} onChange={set('name')} required maxLength={120} autoComplete="name" /></label>
          <label className="w6">Your email (for questions)<input type="email" value={f.email} onChange={set('email')} maxLength={254} autoComplete="email" /></label>
          {err && <p className="error w12">{err}</p>}
          <div className="w12 row"><button className="btn primary" disabled={!!busy}>{busy || 'Send results'}</button></div>
          <p className="small muted w12">Only {info.company} sees what you send. Anyone with this link can send results, so keep it to your lab.</p>
        </form>}
      </div>
    </div>
  );
}
