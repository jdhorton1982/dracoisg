import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { errorText, supabase } from '../lib/supabase';

interface Enrollment { factorId: string; qr: string; secret: string }

/** Authenticator-app enrollment, used on Account security and in onboarding. */
export function MfaEnroll({ onDone }: { onDone?: () => void }) {
  const { refresh } = useAuth();
  const [enroll, setEnroll] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function start() {
    setError('');
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of (list?.all ?? []).filter((x) => x.status === 'unverified')) {
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
    if (error) return setError(errorText(error));
    setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!enroll) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll.factorId, code: code.trim() });
    setBusy(false);
    if (error) return setError(errorText(error));
    await supabase.rpc('log_auth_event', { p_action: 'auth.mfa_enrolled' });
    await refresh();
    onDone?.();
  }

  if (!enroll) {
    return (
      <div className="stack">
        <button className="btn primary" onClick={start} style={{ alignSelf: 'flex-start' }}>Set up authenticator app</button>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }
  return (
    <form onSubmit={confirm} className="stack">
      <p style={{ margin: 0 }}>Scan this with Microsoft Authenticator, Google Authenticator or similar, then enter the 6-digit code.</p>
      <img src={enroll.qr} alt="Authenticator QR code" className="qr" />
      <p className="muted small" style={{ margin: 0 }}>Can't scan? Enter this key: <code>{enroll.secret}</code></p>
      <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required className="code" aria-label="6-digit code"
        value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
      <button className="btn primary" disabled={busy} style={{ alignSelf: 'flex-start' }}>Turn on MFA</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

export function Security() {
  const { hasVerifiedFactor, currentLevel, refresh, session } = useAuth();
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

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
            <p style={{ margin: 0 }}>Authenticator app is <strong>on</strong>. This session is {currentLevel === 'aal2' ? 'verified' : 'not verified'}.</p>
            <button className="btn danger" onClick={removeFactor} style={{ alignSelf: 'flex-start' }}>Remove authenticator app</button>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>Add an authenticator app so a stolen password alone can't get into your account.
              Some organizations require this before you can open them.</p>
            <MfaEnroll onDone={() => setMsg({ kind: 'info', text: 'Authenticator app added. You will be asked for a code each time you sign in.' })} />
          </>
        )}
        {provider === 'azure' && (
          <p className="muted small" style={{ margin: 0 }}>You sign in with Microsoft — your company's Microsoft MFA also applies.</p>
        )}
      </section>

      <section className="card stack">
        <h2>Password</h2>
        <form onSubmit={changePassword} className="row">
          <input type="password" minLength={12} required placeholder="New password (12+ characters)" aria-label="New password"
            autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="btn">Update password</button>
        </form>
      </section>
    </div>
  );
}
