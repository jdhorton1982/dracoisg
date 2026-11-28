import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { supabase } from '../lib/supabase';
import { QcDashboard } from '../components/QcDashboard';

interface Tpl { id: string; name: string; status: string; has_unpublished: boolean; current_version: number }
interface Inv { id: string; email: string }

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Company home: the glass dashboard, filled from Draco Core. App dashboards add their own numbers. */
export function Dashboard() {
  const { session, hasVerifiedFactor } = useAuth();
  const { current, modules } = useOrg();
  const [members, setMembers] = useState(0);
  const [liveApps, setLiveApps] = useState(0);
  const [templates, setTemplates] = useState<Tpl[]>([]);
  const [invites, setInvites] = useState<Inv[]>([]);
  const [activity, setActivity] = useState<string[]>([]);
  const [requireMfa, setRequireMfa] = useState(false);
  const orgId = current?.org_id;
  const isAdmin = current?.role === 'owner' || current?.role === 'admin';
  const firstName = ((session?.user.user_metadata?.full_name as string | undefined) ?? '').split(' ')[0];

  useEffect(() => {
    if (!orgId) return;
    const since = new Date(Date.now() - 13 * 864e5);
    since.setHours(0, 0, 0, 0);
    supabase.from('org_members').select('user_id', { count: 'exact', head: true }).eq('org_id', orgId)
      .then(({ count }) => setMembers(count ?? 0));
    supabase.from('modules').select('key', { count: 'exact', head: true }).eq('status', 'live')
      .then(({ count }) => setLiveApps(count ?? 0));
    supabase.from('creator_templates').select('id,name,status,has_unpublished,current_version')
      .eq('org_id', orgId).neq('status', 'archived').then(({ data }) => setTemplates(data ?? []));
    supabase.from('organizations').select('require_mfa').eq('id', orgId).maybeSingle()
      .then(({ data }) => setRequireMfa(!!data?.require_mfa));
    if (isAdmin) {
      supabase.from('org_invitations').select('id,email').eq('org_id', orgId).eq('status', 'pending')
        .then(({ data }) => setInvites(data ?? []));
      supabase.from('audit_log').select('created_at').eq('org_id', orgId).gte('created_at', since.toISOString())
        .limit(2000).then(({ data }) => setActivity((data ?? []).map((r) => r.created_at)));
    }
  }, [orgId, isAdmin]);

  const published = templates.filter((t) => t.current_version > 0).length;
  const drafts = templates.filter((t) => t.has_unpublished);

  // 14-day activity series
  const days = useMemo(() => {
    const out: { label: string; n: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5);
      const key = d.toDateString();
      out.push({ label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        n: activity.filter((a) => new Date(a).toDateString() === key).length });
    }
    return out;
  }, [activity]);
  const max = Math.max(1, ...days.map((d) => d.n));
  const pts = days.map((d, i) => [i * (600 / 13), 180 - (d.n / max) * 150] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');

  // setup progress
  const steps = [
    { done: true, label: 'Company created' },
    { done: hasVerifiedFactor, label: 'MFA turned on for your account', to: '/security' },
    { done: requireMfa, label: 'MFA required for the whole company', to: `/org/${orgId}/settings`, admin: true },
    { done: members > 1 || invites.length > 0, label: 'First teammate invited', to: `/org/${orgId}/members`, admin: true },
    { done: published > 0, label: 'First form published in Creator', to: `/org/${orgId}/creator` },
    { done: modules.length > 0, label: 'Modules switched on', to: `/org/${orgId}/modules` },
  ].filter((s) => isAdmin || !s.admin);
  const pct = Math.round((steps.filter((s) => s.done).length / steps.length) * 100);
  const angle = Math.PI * (1 - pct / 100);
  const gx = 100 + 80 * Math.cos(angle);
  const gy = 110 - 80 * Math.sin(angle);

  if (!current) return null;

  return (
    <div className="page dash">
      <section className="card stack dash-hero">
        <div className="row between" style={{ alignItems: 'flex-end' }}>
          <div>
            <span className="dr-badge">{current.plan_type === 'suite' ? 'Draco Suite' : current.plan_type === 'single_app' ? 'Single app' : 'Setting up'} · {current.role}</span>
            <h1 className="dash-title">{greeting()}{firstName ? `, ${firstName}` : ''}</h1>
            <p className="muted" style={{ margin: 0 }}>{current.org_name}{requireMfa ? ' · MFA required for everyone' : ''}</p>
          </div>
          <div className="row">
            <Link className="btn" to={`/org/${orgId}/members`}>Invite people</Link>
            <Link className="btn primary" to={`/org/${orgId}/creator`}>+ New form</Link>
          </div>
        </div>
        <div className="kpis">
          <div className="dr-kpi"><span>Modules switched on</span><b>{modules.length}<small> / {liveApps}</small></b></div>
          <div className="dr-kpi"><span>Team members</span><b>{members}</b>{invites.length > 0 && <em>{invites.length} invited</em>}</div>
          <div className="dr-kpi"><span>Published forms</span><b>{published}</b>{drafts.length > 0 && <em>{drafts.length} with unpublished edits</em>}</div>
          <div className="dr-kpi"><span>Your sign-in</span><b>{hasVerifiedFactor ? 'MFA on' : 'MFA off'}</b>
            {!hasVerifiedFactor && <em className="warn-text">Turn it on</em>}</div>
        </div>
      </section>

      {orgId && <QcDashboard orgId={orgId} role={current.role} me={session?.user.id ?? ''} />}

      <div className="dash-row">
        <section className="card dash-chart">
          <h2>Company activity</h2>
          <p className="muted small" style={{ margin: 0 }}>Changes recorded in the audit log, last 14 days</p>
          {isAdmin ? (
            <>
              <svg viewBox="0 0 600 200" preserveAspectRatio="none" className="chart" role="img"
                aria-label={`Activity over 14 days, ${activity.length} events in total`}>
                <defs><linearGradient id="dashg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="var(--primary)" stopOpacity="0.45" />
                  <stop offset="1" stopColor="var(--primary)" stopOpacity="0" /></linearGradient></defs>
                {[30, 105, 180].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="var(--line-subtle)" vectorEffect="non-scaling-stroke" />)}
                <path d={`${line} L600 200 L0 200 Z`} fill="url(#dashg)" />
                <path d={line} fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <div className="row between small muted"><span>{days[0]?.label}</span><span>{activity.length} events</span><span>Today</span></div>
            </>
          ) : <p className="muted">Owners and admins see company activity here.</p>}
        </section>

        <section className="card dash-gauge">
          <h2>Setup progress</h2>
          <svg viewBox="0 0 200 120" className="gauge" role="img" aria-label={`Setup ${pct} percent complete`}>
            <path d="M20 110 A80 80 0 0 1 180 110" fill="none" stroke="var(--line)" strokeWidth="14" strokeLinecap="round" />
            {pct > 0 && <path d={`M20 110 A80 80 0 0 1 ${gx.toFixed(1)} ${gy.toFixed(1)}`} fill="none"
              stroke="var(--dot-ok)" strokeWidth="14" strokeLinecap="round" />}
            <text x="100" y="102" textAnchor="middle" fill="var(--ink)" className="gauge-num">{pct}%</text>
          </svg>
          <ul className="steps">
            {steps.map((s) => (
              <li key={s.label} className={s.done ? 'done' : ''}>
                <span className="tick" aria-hidden="true">{s.done ? '✓' : ''}</span>
                {s.done || !s.to ? s.label : <Link to={s.to}>{s.label}</Link>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card">
        <h2>Needs your attention</h2>
        {invites.length === 0 && drafts.length === 0 && hasVerifiedFactor && (
          <p className="muted" style={{ margin: 0 }}>All clear.</p>
        )}
        {!hasVerifiedFactor && (
          <div className="dr-flag"><span className="dr-flag__dot dr-flag__dot--critical" />
            <span>Your account has no MFA yet. <Link to="/security">Set up an authenticator app</Link></span></div>
        )}
        {drafts.map((d) => (
          <div key={d.id} className="dr-flag"><span className="dr-flag__dot dr-flag__dot--warning" />
            <span>Form <b>{d.name}</b> has edits that aren't published</span>
            <em><Link to={`/org/${orgId}/creator`}>Open Creator</Link></em></div>
        ))}
        {invites.map((i) => (
          <div key={i.id} className="dr-flag"><span className="dr-flag__dot" />
            <span>Invitation waiting for <span className="mono">{i.email}</span></span>
            <em><Link to={`/org/${orgId}/members`}>Members</Link></em></div>
        ))}
      </section>
    </div>
  );
}
