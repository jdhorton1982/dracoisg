import { useEffect, useState } from 'react';
import { errorText, supabase } from '../lib/supabase';

// Consent screen for apps (Claude and other MCP clients) asking to use a
// person's Draco account. Supabase Auth's OAuth 2.1 server sends people here
// with ?authorization_id=…; they're already signed in by the time this shows.
interface Details { authorization_id?: string; redirect_url?: string; redirect_uri?: string; scope?: string;
  client?: { name?: string; uri?: string; logo_uri?: string; client_name?: string } }

export function OAuthConsent() {
  const id = new URLSearchParams(window.location.search).get('authorization_id');
  const [d, setD] = useState<Details | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) { setErr('This sign-in link is missing its request. Start again from the app.'); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.auth as any).oauth.getAuthorizationDetails(id).then(({ data, error }: { data: Details; error: unknown }) => {
      if (error) { setErr(errorText(error)); return; }
      if (data && !data.authorization_id && data.redirect_url) { window.location.href = data.redirect_url; return; } // already allowed before
      setD(data);
    });
  }, [id]);
  async function decide(allow: boolean) {
    if (!id) return;
    setBusy(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const o = (supabase.auth as any).oauth;
    const { data, error } = allow ? await o.approveAuthorization(id) : await o.denyAuthorization(id);
    if (error) { setErr(errorText(error)); setBusy(false); return; }
    window.location.href = data.redirect_url;
  }
  const name = d?.client?.name || d?.client?.client_name || 'An app';
  const host = (() => { try { return new URL(d?.redirect_uri ?? '').host; } catch { return ''; } })();
  return (
    <div className="auth-wrap"><div className="auth-card card stack" style={{ maxWidth: 520 }}>
      <div className="row"><span className="dr-brand__mark"><img src="/draco-dragon-mark.png" alt="" /></span><strong>Draco</strong></div>
      {err ? <p className="error">{err}</p> : !d ? <p className="muted">Loading…</p> : <>
        <h1 style={{ margin: 0, fontSize: 22 }}>Allow {name} to use your Draco account?</h1>
        {host && <p className="small muted">It will return to {host}</p>}
        <ul className="stack" style={{ paddingLeft: 18, margin: 0 }}>
          <li>See the companies and projects you can see in Draco, and their records.</li>
          <li>Create and update records you're allowed to change. It will ask you before it does.</li>
          <li>Billing, estimates and labor cost only if your role already shows them.</li>
        </ul>
        <p className="small muted">Everything it does is recorded in your company's audit log. You can remove access any time from the app's connector settings.</p>
        <div className="row"><button className="btn primary" disabled={busy} onClick={() => decide(true)}>Allow</button>
          <button className="btn" disabled={busy} onClick={() => decide(false)}>Deny</button></div>
      </>}
    </div></div>
  );
}
