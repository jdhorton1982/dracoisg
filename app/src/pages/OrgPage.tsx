import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { errorText, ROLES, supabase, type OrgRole } from '../lib/supabase';
import { appIcon } from '../lib/apps';
import ModuleFrame from './ModuleFrame';
import { Creator } from './Creator';
import { useOrg } from '../lib/org';

interface Org {
  id: string; name: string; slug: string; plan_type: string;
  require_mfa: boolean; allowed_email_domains: string[];
}
interface Member { user_id: string; role: OrgRole; status: string; created_at: string;
  profile: { email: string; full_name: string | null } | null }
interface Invitation { id: string; email: string; role: OrgRole; status: string; expires_at: string }
interface Module { key: string; name: string; category: string; status: string; standalone_url: string | null; description: string | null; sold_separately: boolean }
interface OrgModule { module_key: string; source: string; active: boolean; ends_at: string | null }
interface AuditRow { id: number; created_at: string; action: string; actor_id: string | null;
  target_type: string | null; target_id: string | null; details: Record<string, unknown>; aal: string | null }

export function OrgPage() {
  const { orgId = '' } = useParams();
  const { session } = useAuth();
  const [org, setOrg] = useState<Org | null>(null);
  const [myRole, setMyRole] = useState<OrgRole | null>(null);
  const [loaded, setLoaded] = useState(false);
  const { setCurrent } = useOrg();
  useEffect(() => { if (orgId) setCurrent(orgId); }, [orgId, setCurrent]);

  const load = useCallback(async () => {
    const [o, m] = await Promise.all([
      supabase.from('organizations').select('id,name,slug,plan_type,require_mfa,allowed_email_domains')
        .eq('id', orgId).maybeSingle(),
      supabase.from('org_members').select('role').eq('org_id', orgId)
        .eq('user_id', session!.user.id).maybeSingle(),
    ]);
    setOrg(o.data as Org | null);
    setMyRole((m.data?.role as OrgRole) ?? null);
    setLoaded(true);
  }, [orgId, session]);

  useEffect(() => { load(); }, [load]);

  if (!loaded) return <div className="page muted">Loading…</div>;
  if (!org) return <div className="page"><p className="error">This organization isn't available. You may need to verify MFA.</p></div>;

  const isAdmin = myRole === 'owner' || myRole === 'admin';

  return (
    <div className="page">
      <div className="dr-app__title">
        <span className="dr-brand__mark"><img src="/draco-dragon-mark.png" alt="" /></span>
        <div>
          <h1 style={{ margin: 0 }}>{org.name}</h1>
          <span className="dr-app__crumbs">
            {org.plan_type === 'suite' ? 'Draco Suite' : org.plan_type === 'single_app' ? 'Single app' : 'No plan yet'}
            {org.require_mfa ? ' · MFA required' : ''}
          </span>
        </div>
      </div>
      <nav className="dr-tabs" aria-label={org.name}>
        <NavLink to="modules">Apps</NavLink>
        <NavLink to="members">Members</NavLink>
        {isAdmin && <NavLink to="settings">Security settings</NavLink>}
        {isAdmin && <NavLink to="audit">Audit log</NavLink>}
        <NavLink to="creator" className="dr-tabs__creator">Creator</NavLink>
      </nav>
      <Routes>
        <Route index element={<Navigate to="modules" replace />} />
        <Route path="modules" element={<Modules org={org} />} />
        <Route path="m/:moduleKey" element={<ModuleFrame />} />
        <Route path="members" element={<Members org={org} myRole={myRole} />} />
        <Route path="creator" element={<Creator orgId={org.id} myRole={myRole} />} />
        {isAdmin && <Route path="settings" element={<Settings org={org} onSaved={load} />} />}
        {isAdmin && <Route path="audit" element={<Audit org={org} />} />}
        <Route path="*" element={<Navigate to="modules" replace />} />
      </Routes>
    </div>
  );
}

function Modules({ org }: { org: Org }) {
  const [catalog, setCatalog] = useState<Module[]>([]);
  const [mine, setMine] = useState<OrgModule[]>([]);
  useEffect(() => {
    supabase.from('modules').select('key,name,category,status,standalone_url,description,sold_separately').neq('status', 'retired').order('sort_order')
      .then(({ data }) => setCatalog(data ?? []));
    supabase.from('org_modules').select('module_key,source,active,ends_at').eq('org_id', org.id)
      .then(({ data }) => setMine(data ?? []));
  }, [org.id]);

  const on = new Map(mine.filter((m) => m.active).map((m) => [m.module_key, m]));
  const categories = [...new Set(catalog.map((m) => m.category))];

  return (
    <div className="stack">
      <p className="muted">
        {org.plan_type === 'suite' ? 'Draco Suite — modules in your contract are switched on.'
          : 'Modules switch on when you subscribe to an app or sign a Draco Suite contract.'}
      </p>
      {categories.map((cat) => (
        <section key={cat} className="card">
          <h2>{cat}</h2>
          <div className="module-grid">
            {catalog.filter((m) => m.category === cat).map((m) => {
              const active = on.get(m.key);
              return (
                <div key={m.key} className={`module ${active ? '' : 'off'}`}>
                  <span className="dr-appicon dr-appicon--lg" style={{ background: appIcon(m.key).color }}>{appIcon(m.key).initials}</span>
                  <div>
                    <div className="module-name">{m.name}</div>
                    {m.description && <div className="module-desc">{m.description}</div>}
                    {active ? <span className="dr-badge">On · {active.source}</span>
                      : m.status === 'development' ? <span className="dr-badge dr-badge--pilot">Coming soon</span>
                      : !m.sold_separately ? <span className="small muted">Draco Suite only</span>
                      : <span className="small muted">Not included</span>}
                    {active && m.standalone_url && <NavLink className="dr-btn dr-btn--sm module-open" to={`../m/${m.key}`}>Open</NavLink>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function Members({ org, myRole }: { org: Org; myRole: OrgRole | null }) {
  const { session } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<OrgRole>('inspector');
  const [error, setError] = useState('');
  const isAdmin = myRole === 'owner' || myRole === 'admin';

  const load = useCallback(async () => {
    const m = await supabase.from('org_members')
      .select('user_id,role,status,created_at,profile:profiles(email,full_name)')
      .eq('org_id', org.id).order('created_at');
    setMembers((m.data as unknown as Member[]) ?? []);
    if (isAdmin) {
      const i = await supabase.from('org_invitations').select('id,email,role,status,expires_at')
        .eq('org_id', org.id).eq('status', 'pending').order('created_at', { ascending: false });
      setInvites(i.data ?? []);
    }
  }, [org.id, isAdmin]);

  useEffect(() => { load(); }, [load]);

  async function run(p: PromiseLike<{ error: unknown }>) {
    setError('');
    const { error } = await p;
    if (error) setError(errorText(error)); else load();
  }

  function invite(e: FormEvent) {
    e.preventDefault();
    run(supabase.rpc('invite_member', { p_org: org.id, p_email: email, p_role: role }).then((r) => {
      if (!r.error) setEmail('');
      return r;
    }));
  }

  const assignable = ROLES.filter((r) => r !== 'owner' && (myRole === 'owner' || r !== 'admin'));

  return (
    <div className="stack">
      {error && <p className="error">{error}</p>}
      <section className="card">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead>
          <tbody>
            {members.map((m) => {
              const self = m.user_id === session?.user.id;
              const canEdit = isAdmin && !self && (myRole === 'owner' || !['owner', 'admin'].includes(m.role));
              return (
                <tr key={m.user_id}>
                  <td>{m.profile?.full_name ?? '—'}</td>
                  <td>{m.profile?.email}</td>
                  <td>
                    {canEdit ? (
                      <select value={m.role} onChange={(e) =>
                        run(supabase.rpc('set_member_role', { p_org: org.id, p_user: m.user_id, p_role: e.target.value }))}>
                        {(myRole === 'owner' ? ROLES : assignable).map((r) => <option key={r}>{r}</option>)}
                      </select>
                    ) : m.role}
                  </td>
                  <td className="right">
                    {(canEdit || self) && (
                      <button className="link danger" onClick={() => {
                        if (confirm(self ? 'Leave this organization?' : 'Remove this member?'))
                          run(supabase.rpc('remove_member', { p_org: org.id, p_user: m.user_id }));
                      }}>{self ? 'Leave' : 'Remove'}</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {isAdmin && (
        <section className="card stack">
          <h2>Invite someone</h2>
          <form onSubmit={invite} className="row">
            <input type="email" required placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
              {assignable.map((r) => <option key={r}>{r}</option>)}
            </select>
            <button className="btn primary">Invite</button>
          </form>
          <p className="muted small">They join by signing in to Draco with that email address. Auditor seats are read-only.</p>
          {invites.map((i) => (
            <div key={i.id} className="row between">
              <span>{i.email} · {i.role} · expires {new Date(i.expires_at).toLocaleDateString()}</span>
              <button className="link danger" onClick={() => run(supabase.rpc('revoke_invitation', { p_invitation: i.id }))}>Revoke</button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Settings({ org, onSaved }: { org: Org; onSaved: () => void }) {
  const { currentLevel } = useAuth();
  const [name, setName] = useState(org.name);
  const [requireMfa, setRequireMfa] = useState(org.require_mfa);
  const [domains, setDomains] = useState(org.allowed_email_domains.join(', '));
  const [msg, setMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('update_organization', {
      p_org: org.id, p_name: name, p_require_mfa: requireMfa,
      p_allowed_email_domains: domains.split(',').map((d) => d.trim()).filter(Boolean),
    });
    if (error) return setMsg({ kind: 'error', text: errorText(error) });
    setMsg({ kind: 'info', text: 'Saved.' });
    onSaved();
  }

  return (
    <form className="card stack" onSubmit={save}>
      {msg && <p className={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</p>}
      <label>Organization name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="check">
        <input type="checkbox" checked={requireMfa} onChange={(e) => setRequireMfa(e.target.checked)} />
        Require two-step verification (MFA) for everyone in this organization
      </label>
      {requireMfa && !org.require_mfa && currentLevel !== 'aal2' && (
        <p className="warn-text small">Turn on MFA for your own account first (Account security), or you'll be blocked from saving.</p>
      )}
      <label>Company email domains <span className="muted small">(comma separated, e.g. acme.com — used for company sign-in later)</span>
        <input value={domains} onChange={(e) => setDomains(e.target.value)} />
      </label>
      <button className="btn primary">Save</button>
    </form>
  );
}

function Audit({ org }: { org: Org }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [people, setPeople] = useState<Record<string, string>>({});
  useEffect(() => {
    supabase.from('audit_log').select('id,created_at,action,actor_id,target_type,target_id,details,aal')
      .eq('org_id', org.id).order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => setRows(data ?? []));
    supabase.from('profiles').select('id,email').then(({ data }) =>
      setPeople(Object.fromEntries((data ?? []).map((p) => [p.id, p.email]))));
  }, [org.id]);

  function exportCsv() {
    const head = ['time', 'actor', 'action', 'target_type', 'target_id', 'mfa', 'details'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [r.created_at, people[r.actor_id ?? ''] ?? r.actor_id, r.action,
      r.target_type, r.target_id, r.aal, JSON.stringify(r.details)].map(esc).join(','));
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${org.slug}-audit-log.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <section className="card stack">
      <div className="row between"><h2>Audit log</h2><button className="btn" onClick={exportCsv}>Export CSV</button></div>
      <table>
        <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Details</th><th>MFA</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{new Date(r.created_at).toLocaleString()}</td>
              <td>{people[r.actor_id ?? ''] ?? '—'}</td>
              <td><code>{r.action}</code></td>
              <td className="small">{Object.keys(r.details ?? {}).length ? JSON.stringify(r.details) : ''}</td>
              <td>{r.aal === 'aal2' ? '✓' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
