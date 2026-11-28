import { RollupPage } from './Rollup';
import { actionLabel, detailLines, type Names } from '../lib/auditText';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { LabResults } from './LabResults';
import { NavLink, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { errorText, ROLES, supabase, type OrgRole } from '../lib/supabase';
import { appIcon } from '../lib/apps';
import ModuleFrame from './ModuleFrame';
import { IndustryPicker } from '../components/IndustryPicker';
import { COMPANY_AREAS, industryLabel, loadIndustryCatalog, recommendedFor, type IndustryCatalog } from '../lib/industries';
import { Creator } from './Creator';
import { useOrg } from '../lib/org';
import { Projects } from './Projects';
import { Connections } from './Connections';
import { FormsPage } from './Forms';
import { ChatPage } from './Chat';

interface Org {
  id: string; name: string; slug: string; plan_type: string;
  require_mfa: boolean; allowed_email_domains: string[];
}
interface Member { user_id: string; role: OrgRole; status: string; created_at: string;
  profile: { email: string; full_name: string | null } | null }
interface Invitation { id: string; email: string; role: OrgRole; status: string; expires_at: string }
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
  const location = useLocation();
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

  // A module fills the work area: no company header or tabs around it.
  if (/^\/org\/[^/]+\/forms(\/|$)/.test(location.pathname)) {
    return <div className="page page--module"><Routes><Route path="forms" element={<FormsPage orgId={org.id} orgName={org.name} projectId={null} projectLabel={null} myRole={myRole}
      header={<header className="pm-head"><div><span className="pm-crumb">{org.name}</span><h1>Forms &amp; Safety</h1></div></header>} />} /></Routes></div>;
  }
  if (/^\/org\/[^/]+\/chat(\/|$)/.test(location.pathname)) {
    const el = <ChatPage orgId={org.id} orgName={org.name} myRole={myRole} />;
    return <div className="page page--module page--chat"><Routes><Route path="chat" element={el} /><Route path="chat/:threadId" element={el} /></Routes></div>;
  }
  if (/^\/org\/[^/]+\/lab(\/|$)/.test(location.pathname)) {
    return <div className="page page--module"><Routes><Route path="lab" element={<LabResults orgId={org.id} orgName={org.name} myRole={myRole} />} /></Routes></div>;
  }
  if (/^\/org\/[^/]+\/rollup(\/|$)/.test(location.pathname)) {
    return <div className="page page--module"><Routes><Route path="rollup" element={<RollupPage orgId={org.id} orgName={org.name} myRole={myRole} />} /></Routes></div>;
  }
  if (/\/projects(\/|$)/.test(location.pathname)) {
    return <div className="page page--module"><Routes><Route path="projects/*" element={<Projects orgId={org.id} orgName={org.name} myRole={myRole} />} /></Routes></div>;
  }
  if (/\/m\/[^/]+/.test(location.pathname)) {
    return <div className="page page--module"><Routes><Route path="m/:moduleKey" element={<ModuleFrame />} /></Routes></div>;
  }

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
        <NavLink to="connections">Connections</NavLink>
        <NavLink to="creator" className="dr-tabs__creator">Creator</NavLink>
      </nav>
      <Routes>
        <Route index element={<Navigate to="modules" replace />} />
        <Route path="modules" element={<Modules org={org} myRole={myRole} />} />
        <Route path="m/:moduleKey" element={<ModuleFrame />} />
        <Route path="members" element={<Members org={org} myRole={myRole} />} />
        <Route path="connections" element={<Connections orgId={org.id} myRole={myRole} />} />
        <Route path="creator" element={<Creator orgId={org.id} myRole={myRole} />} />
        {isAdmin && <Route path="settings" element={<Settings org={org} onSaved={load} />} />}
        {isAdmin && <Route path="audit" element={<Audit org={org} />} />}
        <Route path="*" element={<Navigate to="modules" replace />} />
      </Routes>
    </div>
  );
}

function Modules({ org, myRole }: { org: Org; myRole: OrgRole | null }) {
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const [cat, setCat] = useState<IndustryCatalog | null>(null);
  const [mine, setMine] = useState<OrgModule[]>([]);
  const [industries, setIndustries] = useState<string[]>([]);
  const [picks, setPicks] = useState<string[]>([]);
  const [saved, setSaved] = useState<{ industries: string[]; picks: string[] }>({ industries: [], picks: [] });
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadIndustryCatalog().then(setCat);
    supabase.from('org_modules').select('module_key,source,active,ends_at').eq('org_id', org.id)
      .then(({ data }) => setMine(data ?? []));
    Promise.all([
      supabase.from('org_industries').select('industry_key').eq('org_id', org.id),
      supabase.from('org_module_picks').select('module_key').eq('org_id', org.id),
    ]).then(([i, p]) => {
      const ind = (i.data ?? []).map((r) => r.industry_key as string);
      const pk = (p.data ?? []).map((r) => r.module_key as string);
      setIndustries(ind); setPicks(pk); setSaved({ industries: ind, picks: pk });
      if (ind.length === 0) setEditing(true);
    });
  }, [org.id]);

  if (!cat) return <div className="card muted">Loading modules…</div>;

  const on = new Map(mine.filter((m) => m.active).map((m) => [m.module_key, m]));
  const byKey = new Map(cat.modules.map((m) => [m.key, m]));
  const dirty = JSON.stringify([...industries].sort()) !== JSON.stringify([...saved.industries].sort())
    || JSON.stringify([...picks].sort()) !== JSON.stringify([...saved.picks].sort());

  function chooseIndustries(next: string[]) {
    // Newly chosen industries pre-tick their recommended modules; nothing is un-ticked for you.
    const added = next.filter((k) => !industries.includes(k));
    setIndustries(next);
    if (added.length && cat) setPicks((p) => [...new Set([...p, ...recommendedFor(cat, added)])]);
  }
  const togglePick = (k: string) => setPicks((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  async function save() {
    setBusy(true); setError('');
    const a = await supabase.rpc('set_org_industries', { p_org: org.id, p_industries: industries });
    const b = a.error ? null : await supabase.rpc('set_org_module_picks', { p_org: org.id, p_modules: picks });
    setBusy(false);
    const err = a.error ?? b?.error;
    if (err) return setError(errorText(err));
    setSaved({ industries, picks }); setEditing(false);
  }

  const card = (key: string) => {
    const m = byKey.get(key);
    if (!m) return null;
    const active = on.get(m.key);
    const picked = picks.includes(m.key);
    return (
      <div key={m.key} className={`module ${active || picked ? '' : 'off'}`}>
        <span className="dr-appicon dr-appicon--lg" style={{ background: appIcon(m.key).color }}>{appIcon(m.key).initials}</span>
        <div>
          <div className="module-name">{m.name}</div>
          {m.description && <div className="module-desc">{m.description}</div>}
          <div className="module-status">
            {active ? <span className="dr-badge">On · {active.source}</span>
              : isAdmin ? (
                <label className={`module-pick ${picked ? 'on' : ''}`}>
                  <input type="checkbox" checked={picked} onChange={() => togglePick(m.key)} /> {picked ? 'Picked' : 'Pick'}
                </label>
              ) : picked ? <span className="dr-badge dr-badge--pick">Picked</span>
              : <span className="small muted">Not picked</span>}
            {!active && m.status === 'development' && <span className="dr-badge dr-badge--pilot">Coming soon</span>}
          </div>
          {active && m.standalone_url && <NavLink className="dr-btn dr-btn--sm module-open" to={`../m/${m.key}`}>Open</NavLink>}
        </div>
      </div>
    );
  };

  // Industry-specific modules for each chosen industry/sector, in catalog order.
  const sections = industries
    .map((k) => ({
      key: k, label: industryLabel(cat.industries, k),
      sort: cat.industries.find((i) => i.key === k)?.sort_order ?? 999,
      modules: cat.links.filter((l) => l.industry_key === k && !byKey.get(l.module_key)?.company_wide)
        .sort((a, b) => a.sort_order - b.sort_order).map((l) => l.module_key),
    }))
    .sort((a, b) => a.sort - b.sort);

  return (
    <div className="stack">
      <section className="card">
        <div className="row between">
          <div>
            <h2>Your industries</h2>
            <p className="muted small">
              {saved.industries.length
                ? saved.industries.map((k) => industryLabel(cat.industries, k)).join(' · ')
                : 'Pick the industries your company works in. The modules for each one show up below for you to pick and choose.'}
            </p>
          </div>
          {isAdmin && !editing && <button className="btn" onClick={() => setEditing(true)}>Change industries</button>}
        </div>
        {editing && (
          <IndustryPicker industries={cat.industries} value={industries} onChange={chooseIndustries} disabled={!isAdmin} />
        )}
        {!isAdmin && editing && <p className="muted small">Only owners and admins can change industries.</p>}
      </section>

      <p className="muted">
        {org.plan_type === 'suite'
          ? 'Draco Suite: modules in your contract are switched on. Picked modules are the ones you want in your plan; we use them for your quote.'
          : 'Pick the modules you want. Your picks are what your Draco quote is built from; a module switches on when your contract starts.'}
      </p>

      {industries.length > 0 && (
        <section className="card">
          <h2>Every company</h2>
          <p className="muted small">Running the business, whatever your industry: winning the work, running the projects, your people and equipment, quality and materials.</p>
          {COMPANY_AREAS.map((area) => {
            const list = cat.modules.filter((m) => m.company_wide && m.category === area);
            if (!list.length) return null;
            return (
              <div key={area} className="company-area">
                <h3>{area}</h3>
                <div className="module-grid">{list.map((m) => card(m.key))}</div>
              </div>
            );
          })}
        </section>
      )}
      {sections.map((sec) => (
        <section key={sec.key} className="card">
          <h2>{sec.label}</h2>
          <div className="module-grid">{sec.modules.map(card)}</div>
        </section>
      ))}

      {isAdmin && (dirty || error) && (
        <div className="save-bar card">
          {error && <span className="error small">{error}</span>}
          <span className="muted small">{picks.length} module{picks.length === 1 ? '' : 's'} picked across {industries.length} industr{industries.length === 1 ? 'y' : 'ies'}</span>
          <button className="btn" disabled={busy} onClick={() => { setIndustries(saved.industries); setPicks(saved.picks); setError(''); }}>Undo</button>
          <button className="btn primary" disabled={busy || industries.length === 0} onClick={save}>Save</button>
        </div>
      )}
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
  const [names, setNames] = useState<Names>({});
  useEffect(() => {
    supabase.from('audit_log').select('id,created_at,action,actor_id,target_type,target_id,details,aal')
      .eq('org_id', org.id).order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => setRows(data ?? []));
    supabase.from('profiles').select('id,email').then(({ data }) =>
      setPeople(Object.fromEntries((data ?? []).map((p) => [p.id, p.email]))));
    // Names for the keys and ids that turn up in details, so the log reads in plain words.
    Promise.all([
      supabase.from('modules').select('key,name'),
      supabase.from('industries').select('key,name'),
      supabase.from('projects').select('id,name').eq('org_id', org.id),
    ]).then(([m, i, p]) => setNames(Object.fromEntries([
      ...(i.data ?? []).map((x) => [x.key, x.name]),
      ...(m.data ?? []).map((x) => [x.key, x.name]),
      ...(p.data ?? []).map((x) => [x.id, x.name]),
    ])));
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
      <table className="audit-table">
        <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Details</th><th>MFA</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{new Date(r.created_at).toLocaleString()}</td>
              <td>{people[r.actor_id ?? ''] ?? '—'}</td>
              <td title={r.action}>{actionLabel(r.action)}</td>
              <td className="small audit-details">
                {detailLines(r.details, { ...names, ...people }).map((d) => (
                  <div key={d.label}><span className="muted">{d.label}:</span> {d.text}</div>
                ))}
              </td>
              <td>{r.aal === 'aal2' ? '✓' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
