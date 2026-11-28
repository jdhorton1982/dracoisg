import { useEffect, useState, type FormEvent } from 'react';
import { errorText, supabase } from '../lib/supabase';

type Mode = 'signin' | 'signup' | 'reset';

export function SignIn() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  // Only offer the sign-in services that are switched on for this Draco server.
  const [sso, setSso] = useState<{ azure?: boolean; google?: boolean }>({});
  useEffect(() => {
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } })
      .then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.external) setSso({ azure: !!j.external.azure, google: !!j.external.google }); }).catch(() => { /* email sign-in still works */ });
  }, []);

  const redirectTo = window.location.origin;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({
          email, password, options: { emailRedirectTo: redirectTo, data: { full_name: fullName } },
        });
        if (error) throw error;
        setMsg({ kind: 'info', text: 'Check your email to confirm your account, then sign in.' });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${redirectTo}/security` });
        if (error) throw error;
        setMsg({ kind: 'info', text: 'If that email has an account, a reset link is on its way.' });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function oauth(provider: 'azure' | 'google') {
    setMsg(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, scopes: provider === 'azure' ? 'openid email profile' : undefined },
    });
    if (error) setMsg({ kind: 'error', text: /not enabled|unsupported provider/i.test(error.message) ? 'That sign-in is not switched on yet. Use your email and password.' : errorText(error) });
  }

  return (
    <div className="dr-root auth-wrap auth-split">
      <section className="auth-hero" aria-hidden="false">
        <img src="/draco-dragon-mark.png" alt="" className="auth-dragon" />
        <h1>The QC suite for every trade on the job.</h1>
        <p>Enter a record once, where the work happens, and never key it again.</p>
        <ul>
          <li>One login for project management, quality control, drawings and materials</li>
          <li>Your company's forms, built once in Creator, used everywhere</li>
          <li>Auditor seats are free · export everything, any time</li>
        </ul>
      </section>
      <div className="card auth-card">
        <div className="auth-brand">
          <span className="dr-brand__mark"><img src="/draco-dragon-mark.png" alt="" /></span>
          <span><b>Draco</b><small>Industrial Software Group</small></span>
        </div>
        <span className="dr-pill">One login · every QC app</span>

        {sso.azure && <button className="btn sso" onClick={() => oauth('azure')}>Sign in with Microsoft</button>}
        {sso.google && <button className="btn sso" onClick={() => oauth('google')}>Sign in with Google</button>}

        {(sso.azure || sso.google) && <div className="divider"><span>or</span></div>}

        <form onSubmit={submit} className="stack">
          {mode === 'signup' && (
            <label>Full name<input value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} /></label>
          )}
          <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          {mode !== 'reset' && (
            <label>Password
              <input type="password" required minLength={12}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          <button className="btn primary" disabled={busy}>
            {mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
          </button>
        </form>

        {msg && <p className={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</p>}

        <div className="auth-links">
          {mode !== 'signin' && <button className="link" onClick={() => setMode('signin')}>Back to sign in</button>}
          {mode === 'signin' && <button className="link" onClick={() => setMode('signup')}>Create an account</button>}
          {mode === 'signin' && <button className="link" onClick={() => setMode('reset')}>Forgot password?</button>}
        </div>
      </div>
    </div>
  );
}
