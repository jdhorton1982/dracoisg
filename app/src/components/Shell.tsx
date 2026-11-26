import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Draco AppShell (design system: AppShell) — dark Control Rail, top bar, work area. */
export function Shell({ children }: { children: ReactNode }) {
  const { session, currentLevel, signOut } = useAuth();
  const { pathname } = useLocation();
  const email = session?.user.email ?? '';
  const initials = (session?.user.user_metadata?.full_name as string | undefined ?? email)
    .split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('');
  const crumb = pathname.startsWith('/security') ? 'Account security'
    : pathname.startsWith('/org/') ? 'Organization' : 'Organizations';

  return (
    <div className="dr-root dr-app">
      <aside className="dr-app__rail">
        <div className="dr-app__brand">
          <img src="/draco-dragon-mark.png" alt="" />
          <span>Draco Suite<small>Industrial Software Group</small></span>
        </div>
        <div className="dr-side__label">Draco</div>
        <NavLink to="/" end className="dr-side__item">Organizations</NavLink>
        <NavLink to="/security" className="dr-side__item">Account security</NavLink>
        <div className="rail-foot">
          <span className={`dr-badge ${currentLevel === 'aal2' ? '' : 'dr-badge--pilot'}`}>
            {currentLevel === 'aal2' ? 'MFA verified' : 'MFA not verified'}
          </span>
          <button className="dr-side__item" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <header className="dr-app__top">
        <span className="dr-app__crumbs">Draco / <b>{crumb}</b></span>
        <span className="dr-app__spacer" />
        <span className="muted small hide-sm">{email}</span>
        <span className="dr-avatar" title={email}>{initials || 'D'}</span>
      </header>
      <main className="dr-app__main">{children}</main>
    </div>
  );
}
