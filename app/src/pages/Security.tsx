import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { errorText, supabase } from '../lib/supabase';

interface Enrollment { factorId: string; qr: string; secret: string }

export function Security() {
  const { hasVerifiedFactor, currentLevel, refresh, session } = useAuth();
  const [enroll, setEnroll] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Clean up abandoned (unverified) factors so enrollment can be restarted.
  useEffect(() => {
    supabase.auth.mfa.listFactors().then(({ data }) => {
      (data?.all ?? []).filter((f) => f.status === 'unverified')
        .forEach((f) => { supabase.auth.mfa.unenroll({ factorId: f.id }); });
    });
  }, []);

  async function startEnroll() {
    setMsg(null);
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
    if (error) return setMsg({ kind: 'error', text: errorText(error) });
    setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirmEnroll(e: FormEvent) {
    e.preventDefault();
    if (!enroll) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll.factorId, code: code.trim() });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: errorText(error) });
    await supabase.rpc('log_auth_event', { p_action: 'auth.mfa_enrolled' });
    setEnroll(null);
    setCode('');
    setMsg({ kind: 'info', text: 'Authenticator app added. You will be asked for a code each time you sign in.' });
    await refresh();
  }

  async function removeFactor() {
    if (!confirm('Remove your authenticator app? Organizations that require MFA will lock you out until you add one again.')) return;
    const { data } = await supabase.auth.mfa.listFactors();
    for (const f of data?.totp ?? []) {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
      if (error) return setMsg({ kind: 'error', text: errorText(error) });
    }
    await supabase.rpc('log_auth_event', { p_action: 'auth.mfa_removed' });
    await supabase.auth.refreshSession();
    await refresh();
    setMsg({ kind: 'info', text: 'Authenticator app removed.' });
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return setMsg({ kind: 'error', text: errorText(error) });
    setPassword('');
    setMsg({ kind: 'info', text: 'Password updated.' });
  }

  const provider = session?.user.app_metadata?.provider as string | undefined;

  return (
    <div className="page">
      <h1>Account security</h1>
      {msg && <p className={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</p>}

      <section className="card stack">
        <h2>Two-step verification (MFA)</h2>
        {hasVerifiedFactor ? (
          <>
            <p>Authenticator app is <strong>on</strong>. This session is {currentLevel === 'aal2' ? 'verified' : 'not verified'}.</p>
            <button className="btn danger" onClick={removeFactor}>Remove authenticator app</button>
          </>
        ) : enroll ? (
          <form onSubmit={confirmEnroll} className="stack">
            <p>Scan this with Microsoft Authenticator, Google Authenticator or similar, then enter the 6-digit code.</p>
            <img src={enroll.qr} alt="Authenticator QR code" className="qr" />
            <p className="muted small">Can't scan? Enter this key: <code>{enroll.secret}</code></p>
            <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required className="code"
              value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
            <button className="btn primary" disabled={busy}>Turn on MFA</button>
          </form>
        ) : (
          <>
            <p>Add an authenticator app so a stolen password alone can't get into your account.
              Some organizations require this before you can open them.</p>
            <button className="btn primary" onClick={startEnroll}>Set up authenticator app</button>
          </>
        )}
        {provider === 'azure' && (
          <p className="muted small">You sign in with Microsoft — your company's Microsoft MFA also applies.</p>
        )}
      </section>

      <section className="card stack">
        <h2>Password</h2>
        <form onSubmit={changePassword} className="row">
          <input type="password" minLength={12} required placeholder="New password (12+ characters)"
            autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="btn">Update password</button>
        </form>
      </section>
    </div>
  );
}
