import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { errorText, supabase, type OrgRole } from '../lib/supabase';

interface OrgAccess {
  org_id: string; org_name: string; role: OrgRole; plan_type: string;
  require_mfa: boolean; accessible: boolean;
}
interface Invite { id: string; org_id: string; org_name: string; role: OrgRole; expires_at: string }

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

export function Home() {
  const { hasVerifiedFactor } = useAuth();
  const navigate = useNavigate();
  const { reload: reloadOrgs, setCurrent } = useOrg();
  const [orgs, setOrgs] = useState<OrgAccess[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [o, i] = await Promise.all([
      supabase.rpc('my_org_access'),
      supabase.rpc('my_pending_invitations'),
    ]);
    if (o.error) setError(errorText(o.error)); else setOrgs(o.data ?? []);
    if (!i.error) setInvites(i.data ?? []);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    const { data, error } = await supabase.rpc('create_organization', { p_name: name, p_slug: slug });
    if (error) return setError(error.code === '23505' ? 'That short name is taken — try another.' : errorText(error));
    setCurrent(data.id);
    await reloadOrgs();
    navigate('/');
  }

  async function accept(id: string) {
    const { error } = await supabase.rpc('accept_invitation', { p_invitation: id });
    if (error) return setError(errorText(error));
    await reloadOrgs();
    load();
  }

  return (
    <div className="page">
      <h1>Organizations</h1>
      {error && <p className="error">{error}</p>}

      {invites.length > 0 && (
        <section className="card stack">
          <h2>Invitations</h2>
          {invites.map((inv) => (
            <div key={inv.id} className="row between">
              <span><strong>{inv.org_name}</strong> invited you as <em>{inv.role}</em></span>
              <button className="btn primary" onClick={() => accept(inv.id)}>Join</button>
            </div>
          ))}
        </section>
      )}

      <section className="card stack">
        {orgs.length === 0 && <p className="muted">You're not in any organization yet.</p>}
        {orgs.map((o) => (
          <div key={o.org_id} className="row between org-row">
            <div>
              <div className="org-name">{o.org_name}</div>
              <div className="muted small">
                {o.role} · {o.plan_type === 'suite' ? 'Draco Suite' : o.plan_type === 'single_app' ? 'Single app' : 'No plan yet'}
                {o.require_mfa && ' · MFA required'}
              </div>
            </div>
            {o.accessible ? (
              <button className="btn" onClick={() => { setCurrent(o.org_id); navigate('/'); }}>Open</button>
            ) : (
              <Link className="btn warn" to="/security">
                {hasVerifiedFactor ? 'Verify MFA to open' : 'Set up MFA to open'}
              </Link>
            )}
          </div>
        ))}
      </section>

      <section className="card stack">
        <h2>Create an organization</h2>
        <form onSubmit={create} className="stack">
          <label>Company name
            <input required minLength={2} maxLength={120} value={name}
              onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} />
          </label>
          <label>Short name
            <input required pattern="[a-z0-9][a-z0-9\-]{1,48}[a-z0-9]" value={slug}
              onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} />
          </label>
          <button className="btn primary">Create</button>
        </form>
      </section>
    </div>
  );
}
