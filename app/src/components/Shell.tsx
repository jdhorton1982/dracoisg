import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { appIcon } from '../lib/apps';
import { getTheme, setTheme, nextTheme, THEMES, type Theme } from '../lib/theme';

/** Draco AppShell (design system: AppShell) — Control Rail, top bar, work area. */
export function Shell({ children }: { children: ReactNode }) {
  const { session, currentLevel, signOut } = useAuth();
  const { orgs, current, modules, setCurrent } = useOrg();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [theme, setThemeState] = useState<Theme>(getTheme());

  const email = session?.user.email ?? '';
  const fullName = (session?.user.user_metadata?.full_name as string | undefined) ?? '';
  const initials = (fullName || email).split(/[\s@.]+/).filter(Boolean).slice(0, 2)
    .map((s) => s[0]!.toUpperCase()).join('');
  const isAdmin = current?.role === 'owner' || current?.role === 'admin';
  const base = current ? `/org/${current.org_id}` : '';
  const crumb = pathname === '/' ? 'Dashboard' : pathname.startsWith('/security') ? 'Account security'
    : pathname.startsWith('/orgs') ? 'Organizations' : pathname.split('/')[3]?.replace(/^\w/, (c) => c.toUpperCase()) ?? '';

  function toggleTheme() {
    const next: Theme = nextTheme(theme);
    setTheme(next);
    setThemeState(next);
  }

  return (
    <div className="dr-root dr-app">
      <aside className="dr-app__rail">
        <div className="dr-app__brand">
          <img src="/draco-dragon-mark.png" alt="" />
          <span>Draco Suite<small>{current?.org_name ?? 'Industrial Software Group'}</small></span>
        </div>

        {current && (
          <>
            <NavLink to="/" end className="dr-side__item">Dashboard</NavLink>
            <NavLink to={`${base}/modules`} className="dr-side__item">Apps</NavLink>
            <NavLink to={`${base}/creator`} className="dr-side__item">Creator</NavLink>
            <NavLink to={`${base}/members`} className="dr-side__item">Members</NavLink>
            {isAdmin && <NavLink to={`${base}/settings`} className="dr-side__item">Security settings</NavLink>}
            {isAdmin && <NavLink to={`${base}/audit`} className="dr-side__item">Audit log</NavLink>}
          </>
        )}

        {modules.length > 0 && (
          <>
            <div className="dr-side__label">Your apps</div>
            {modules.map((m) => {
              const ic = appIcon(m.module_key);
              return (
                <NavLink key={m.module_key} to={m.url ? `${base}/m/${m.module_key}` : `${base}/modules`} className="dr-side__item">
                  <span className="dr-appicon" style={{ background: ic.color }}>{ic.initials}</span>{m.name}
                </NavLink>
              );
            })}
          </>
        )}

        <div className="rail-foot">
          {orgs.filter((o) => o.accessible).length > 1 && (
            <select className="dr-select rail-org" aria-label="Switch organization" value={current?.org_id ?? ''}
              onChange={(e) => { setCurrent(e.target.value); navigate('/'); }}>
              {orgs.filter((o) => o.accessible).map((o) => <option key={o.org_id} value={o.org_id}>{o.org_name}</option>)}
            </select>
          )}
          <NavLink to="/orgs" className="dr-side__item">All organizations</NavLink>
          <NavLink to="/security" className="dr-side__item">Account security</NavLink>
          <button className="dr-side__item" onClick={toggleTheme}>
            Theme: {THEMES.find((x) => x.id === theme)!.label}
          </button>
          <span className={`dr-badge ${currentLevel === 'aal2' ? '' : 'dr-badge--pilot'}`}>
            {currentLevel === 'aal2' ? 'MFA verified' : 'MFA not verified'}
          </span>
          <button className="dr-side__item" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <header className="dr-app__top">
        <span className="dr-app__crumbs">{current?.org_name ?? 'Draco'} / <b>{crumb}</b></span>
        <span className="dr-app__spacer" />
        <span className="muted small hide-sm">{email}</span>
        <span className="dr-avatar" title={email}>{initials || 'D'}</span>
      </header>
      <main className="dr-app__main">{children}</main>
    </div>
  );
}
