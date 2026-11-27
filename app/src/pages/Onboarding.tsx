import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { MfaEnroll } from './Security';
import { IndustryPicker } from '../components/IndustryPicker';
import { loadIndustryCatalog, recommendedFor, type IndustryCatalog } from '../lib/industries';

interface Invite { id: string; org_id: string; org_name: string; role: OrgRole }
type Step = 'name' | 'company' | 'industries' | 'mfa' | 'team';
const STEPS: { key: Step; label: string }[] = [
  { key: 'name', label: 'You' }, { key: 'company', label: 'Company' }, { key: 'industries', label: 'Industries' },
  { key: 'mfa', label: 'Secure sign-in' }, { key: 'team', label: 'Your team' },
];
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

/** First-run setup: name → create or join a company → industries (new companies) → MFA → invite the team. */
export function Onboarding() {
  const { session, hasVerifiedFactor } = useAuth();
  const { reload, setCurrent } = useOrg();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('name');
  const [name, setName] = useState((session?.user.user_metadata?.full_name as string | undefined) ?? '');
  const [invites, setInvites] = useState<Invite[]>([]);
  const [company, setCompany] = useState('');
  const [slug, setSlug] = useState('');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [emails, setEmails] = useState('');
  const [role, setRole] = useState<OrgRole>('inspector');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<IndustryCatalog | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => { loadIndustryCatalog().then(setCatalog); }, []);

  useEffect(() => {
    supabase.rpc('my_pending_invitations').then(({ data }) => setInvites((data as Invite[]) ?? []));
  }, []);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const n = name.trim();
    const [a, b] = await Promise.all([
      supabase.auth.updateUser({ data: { full_name: n } }),
      supabase.from('profiles').update({ full_name: n }).eq('id', session!.user.id),
    ]);
    setBusy(false);
    if (a.error || b.error) return setError(errorText(a.error ?? b.error));
    setStep('company');
  }

  async function createCompany(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const { data, error } = await supabase.rpc('create_organization', { p_name: company, p_slug: slug });
    setBusy(false);
    if (error) return setError(error.code === '23505' ? 'That short name is taken — try another.' : errorText(error));
    setOrgId(data.id); setCurrent(data.id);
    setStep('industries');
  }

  async function saveIndustries(e: FormEvent) {
    e.preventDefault();
    if (!orgId || !catalog) return;
    setBusy(true); setError('');
    const a = await supabase.rpc('set_org_industries', { p_org: orgId, p_industries: chosen });
    // Start the company with the recommended modules picked; they can change picks on the Apps page.
    const b = a.error ? null : await supabase.rpc('set_org_module_picks', { p_org: orgId, p_modules: recommendedFor(catalog, chosen) });
    setBusy(false);
    const err = a.error ?? b?.error;
    if (err) return setError(errorText(err));
    setStep(hasVerifiedFactor ? 'team' : 'mfa');
  }

  async function join(inv: Invite) {
    setBusy(true); setError('');
    const { error } = await supabase.rpc('accept_invitation', { p_invitation: inv.id });
    setBusy(false);
    if (error) return setError(errorText(error));
    setOrgId(inv.org_id); setCurrent(inv.org_id); setJoined(true);
    setStep(hasVerifiedFactor ? 'team' : 'mfa');
  }

  async function sendInvites(e: FormEvent) {
    e.preventDefault();
    const list = emails.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    setBusy(true); setError('');
    for (const em of list) {
      const { error } = await supabase.rpc('invite_member', { p_org: orgId, p_email: em, p_role: role });
      if (error) { setBusy(false); return setError(`${em}: ${errorText(error)}`); }
    }
    setBusy(false);
    finish();
  }

  async function finish() {
    await reload();
    navigate('/', { replace: true });
  }

  const idx = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="dr-root auth-wrap">
      <div className="card auth-card onboard">
        <div className="auth-brand">
          <span className="dr-brand__mark"><img src="/draco-dragon-mark.png" alt="" /></span>
          <span><b>Welcome to Draco</b><small>Let's get your company set up</small></span>
        </div>
        <ol className="onboard-steps" aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <li key={s.key} className={i < idx ? 'done' : i === idx ? 'now' : ''} aria-current={i === idx ? 'step' : undefined}>
              <span>{i < idx ? '✓' : i + 1}</span>{s.label}
            </li>
          ))}
        </ol>

        {step === 'name' && (
          <form className="stack" onSubmit={saveName}>
            <h2>What's your name?</h2>
            <label>Full name<input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <p className="muted small" style={{ margin: 0 }}>Shown on records you sign and in your company's member list.</p>
            <button className="btn primary" disabled={busy}>Continue</button>
          </form>
        )}

        {step === 'company' && (
          <div className="stack">
            {invites.length > 0 && (
              <>
                <h2>You've been invited</h2>
                {invites.map((inv) => (
                  <div key={inv.id} className="row between invite-row">
                    <span><strong>{inv.org_name}</strong> · as {inv.role}</span>
                    <button className="btn primary" disabled={busy} onClick={() => join(inv)}>Join</button>
                  </div>
                ))}
                <div className="divider"><span>or start your own</span></div>
              </>
            )}
            <form className="stack" onSubmit={createCompany}>
              <h2>{invites.length ? 'Create a company' : 'Create your company'}</h2>
              <label>Company name
                <input required minLength={2} maxLength={120} value={company} autoComplete="organization"
                  onChange={(e) => { setCompany(e.target.value); setSlug(slugify(e.target.value)); }} />
              </label>
              <label>Short name <span className="muted small">(used in links)</span>
                <input required pattern="[a-z0-9][a-z0-9\-]{1,48}[a-z0-9]" value={slug} onChange={(e) => setSlug(slugify(e.target.value))} />
              </label>
              <button className="btn primary" disabled={busy}>Create company</button>
            </form>
          </div>
        )}

        {step === 'industries' && (
          <form className="stack" onSubmit={saveIndustries}>
            <h2>What industries do you work in?</h2>
            <p className="muted small">Pick every industry your company works in. For Oil &amp; Gas, pick your sectors. We'll suggest the quality control modules for each one, and you can pick and choose on the Apps page.</p>
            {catalog ? <IndustryPicker industries={catalog.industries} value={chosen} onChange={setChosen} disabled={busy} />
              : <p className="muted">Loading industries…</p>}
            <div className="row between">
              <button type="button" className="link" onClick={() => setStep(hasVerifiedFactor ? 'team' : 'mfa')}>Skip for now</button>
              <button className="btn primary" disabled={busy || chosen.length === 0}>Continue</button>
            </div>
          </form>
        )}

        {step === 'mfa' && (
          <div className="stack">
            <h2>Secure your sign-in</h2>
            <p style={{ margin: 0 }}>Add an authenticator app so a stolen password alone can't open your company's records.
              Many owners require this for everyone.</p>
            <MfaEnroll onDone={() => setStep('team')} />
            <button className="link" onClick={() => setStep('team')} style={{ alignSelf: 'flex-start' }}>Skip for now</button>
          </div>
        )}

        {step === 'team' && (
          joined ? (
            <div className="stack">
              <h2>You're in</h2>
              <p style={{ margin: 0 }}>Your company's apps and forms are ready on your dashboard.</p>
              <button className="btn primary" onClick={finish}>Go to dashboard</button>
            </div>
          ) : (
            <form className="stack" onSubmit={sendInvites}>
              <h2>Invite your team</h2>
              <label>Email addresses <span className="muted small">(separate with commas or new lines)</span>
                <textarea rows={3} value={emails} onChange={(e) => setEmails(e.target.value)}
                  placeholder="foreman@company.com, inspector@company.com" />
              </label>
              <label>They join as
                <select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
                  <option value="inspector">Inspector</option><option value="manager">Manager</option>
                  <option value="admin">Admin</option><option value="auditor">Auditor (free, read-only)</option>
                  <option value="viewer">Viewer</option>
                </select>
              </label>
              <div className="row">
                <button className="btn primary" disabled={busy || !emails.trim()}>Send invitations</button>
                <button type="button" className="link" onClick={finish}>Skip — go to dashboard</button>
              </div>
            </form>
          )
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
