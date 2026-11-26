import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { errorText, supabase } from '../lib/supabase';

/** Challenge step shown after sign-in when the user has an authenticator app enrolled. */
export function MfaVerify() {
  const { refresh, signOut } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data: factors, error: fErr } = await supabase.auth.mfa.listFactors();
      if (fErr) throw fErr;
      const factor = (factors.totp ?? []).find((f) => f.status === 'verified');
      if (!factor) throw new Error('No authenticator found on this account');
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
      if (error) throw error;
      await supabase.rpc('log_auth_event', { p_action: 'auth.mfa_verified' });
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dr-root auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <h2>Two-step verification</h2>
        <p className="muted">Enter the 6-digit code from your authenticator app.</p>
        <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
          required value={code} onChange={(e) => setCode(e.target.value)} className="code" autoFocus />
        <button className="btn primary" disabled={busy}>Verify</button>
        {error && <p className="error">{error}</p>}
        <button type="button" className="link" onClick={signOut}>Sign out</button>
      </form>
    </div>
  );
}
