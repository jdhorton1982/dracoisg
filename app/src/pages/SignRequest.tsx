// The page someone opens from a "please sign" email. No Draco login: the link is
// the key, checked by the form-mail server function on every step. It shows the
// form read-only and lets the one requested line be signed.
import { useEffect, useState } from 'react';
import { applyBrand } from '../lib/brand';
import { signByLink, signInfo, type SignInfo } from '../lib/formMail';
import { errorText } from '../lib/supabase';
import { FormSheet } from './FormSheet';

export function SignRequest({ token }: { token: string }) {
  const [info, setInfo] = useState<SignInfo | null>(null); const [bad, setBad] = useState('');
  const [name, setName] = useState(''); const [agree, setAgree] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [done, setDone] = useState('');
  const load = () => signInfo(token).then((i) => { setInfo(i); setName((n) => n || i.signer_name); applyBrand(i.doc_colors ?? null, false); }, (e) => setBad(errorText(e)));
  useEffect(() => {
    document.title = 'Review and sign';
    const c = document.documentElement.classList; c.remove('theme-glass'); c.add('theme-frost');
    document.getElementById('draco-brand-style')?.remove();
    load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  async function sign(e: React.FormEvent) {
    e.preventDefault(); if (!info) return; setBusy(true); setErr('');
    try { const r = await signByLink(token, name.trim()); setDone(r.signed_at); await load(); } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  }
  if (bad) return <main className="signpage"><div className="card"><h1>This link can't be used</h1><p className="muted">{bad}</p></div></main>;
  if (!info) return <main className="signpage"><p className="muted">Loading…</p></main>;
  const rec = info.record; const signed = info.status === 'signed' || !!done;
  return (
    <main className="signpage">
      <header className="signpage__head">
        <div><span className="pm-crumb">{info.org_name}</span><h1>{rec.template_name} <span className="mono">{rec.number}</span></h1>
          <p className="muted">{info.project ? `${info.project} · ` : ''}{rec.record_date}</p></div>
      </header>
      {signed
        ? <div className="card signpage__box"><h2>Signed. Thank you.</h2><p>You signed “{info.field_label}” as <b>{info.signed_name ?? name}</b>{info.signed_at || done ? ` on ${new Date(info.signed_at ?? done).toLocaleString()}` : ''}. {info.org_name} has been given the signed form. You can close this page.</p></div>
        : info.status === 'closed'
        ? <div className="card signpage__box"><h2>This form is already closed</h2><p className="muted">{info.org_name} locked or voided it, so it can no longer be signed here.</p></div>
        : <form className="card signpage__box" onSubmit={sign}>
            <h2>{info.org_name} is asking you to sign</h2>
            <p>Line: <b>{info.field_label}</b>. Read the form below, then sign here. This link expires {new Date(info.expires_at).toLocaleDateString()}.</p>
            <label>Your full name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" required /></label>
            <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this form and typing my name is my signature on it.</label>
            {err && <p className="error">{err}</p>}
            <button className="btn primary" disabled={busy || !agree || name.trim().length < 2}>{busy ? 'Signing…' : 'Sign'}</button>
          </form>}
      <FormSheet rec={rec} data={rec.data} set={() => {}} disabled orgName={info.org_name} projectLabel={info.project}
        sigOf={(id) => rec.signatures.find((s) => s.field === id)} canSign={() => false} onSign={() => {}} />
      <p className="small muted signpage__foot">Sent with Draco. If you were not expecting this, close the page; nothing is signed until you press Sign.</p>
    </main>);
}
