import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { appIcon } from '../lib/apps';
import { COMPANY_AREAS } from '../lib/industries';
import { useChat } from '../lib/chat';
import { StatusMenu } from '../pages/Chat';
import { getTheme, setTheme, nextTheme, THEMES, type Theme } from '../lib/theme';

/** Draco AppShell (design system: AppShell) — Control Rail, top bar, work area. */
/** A plain rail link. Its two-letter badge only shows when the rail is collapsed to icons. */
function Item({ to, end, label, count }: { to: string; end?: boolean; label: string; count?: number }) {
  const w = label.split(/[\s&]+/).filter(Boolean);
  const short = (w.length > 1 ? w[0]![0]! + w[1]![0]! : label.slice(0, 2)).toUpperCase();
  return <NavLink to={to} end={end} className="dr-side__item" title={label}><span className="dr-appicon rail-ic" aria-hidden="true">{short}</span><span className="rail-text">{label}</span>{!!count && <span className="chat-count" aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span>}</NavLink>;
}

export function Shell({ children }: { children: ReactNode }) {
  const { session, currentLevel, signOut } = useAuth();
  const { orgs, current, modules, platformAdmin, setCurrent } = useOrg();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const chat = useChat();
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const [menuOpen, setMenuOpen] = useState(false);
  // Desktop: the rail can be put away for more room. Remembered on this device.
  const [railHidden, setRailHidden] = useState(() => { try { return localStorage.getItem('draco.rail') === 'hidden'; } catch { return false; } });
  function toggleRail() {
    setRailHidden((h) => { try { localStorage.setItem('draco.rail', h ? 'shown' : 'hidden'); } catch { /* storage blocked: lasts this visit */ } return !h; });
  }
  useEffect(() => { setMenuOpen(false); }, [pathname]);

  const email = session?.user.email ?? '';
  const fullName = (session?.user.user_metadata?.full_name as string | undefined) ?? '';
  const initials = (fullName || email).split(/[\s@.]+/).filter(Boolean).slice(0, 2)
    .map((s) => s[0]!.toUpperCase()).join('');
  const isAdmin = current?.role === 'owner' || current?.role === 'admin';
  const base = current ? `/org/${current.org_id}` : '';
  const section = pathname.split('/')[3];
  const crumb = pathname === '/' ? 'Dashboard' : pathname.startsWith('/security') ? 'Account security'
    : pathname.startsWith('/orgs') ? 'Organizations'
    : pathname.startsWith('/admin') ? 'Platform admin'
    : section === 'm' ? (modules.find((m) => m.module_key === pathname.split('/')[4])?.name ?? 'Module')
    : section === 'chat' ? 'Messages'
    : section === 'modules' ? (isAdmin ? 'Plan & modules' : 'Modules')
    : section?.replace(/^\w/, (c) => c.toUpperCase()) ?? '';

  // Business areas first (Every company), then the industry module categories.
  const order = [...COMPANY_AREAS, 'Quality control', 'Drawing tools'];
  const groups = [...new Set(modules.map((m) => m.category))]
    .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    .map((label) => ({ label, items: modules.filter((m) => m.category === label) }));

  function toggleTheme() {
    const next: Theme = nextTheme(theme);
    setTheme(next);
    setThemeState(next);
  }

  return (
    <div className={`dr-root dr-app ${railHidden ? 'dr-app--mini' : ''}`}>
      <aside className="dr-app__rail" id="app-rail">
        <div className="dr-app__brand">
          <img src="/draco-dragon-mark.png" alt="" />
          <span>Draco Suite<small>{current?.org_name ?? 'Industrial Software Group'}</small></span>
          <button type="button" className="rail-mini" aria-controls="app-rail" aria-expanded={!railHidden} onClick={toggleRail}
            title={railHidden ? 'Expand the menu' : 'Collapse the menu to icons'}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={railHidden ? 'M6 3l5 5-5 5' : 'M10 3L5 8l5 5'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span className="sr-only">{railHidden ? 'Expand the menu' : 'Collapse the menu'}</span>
          </button>
          {current && (
            <button type="button" className="rail-toggle" aria-expanded={menuOpen} aria-controls="rail-nav"
              onClick={() => setMenuOpen((o) => !o)}>{menuOpen ? 'Close' : 'Menu'}</button>
          )}
        </div>

        {current && (
          <nav id="rail-nav" className={`rail-nav ${menuOpen ? 'open' : ''}`} aria-label="Your modules">
            <Item to="/" end label="Dashboard" />
            <Item to={`${base}/chat`} label="Messages" count={chat.unread} />
            <Item to={`${base}/rollup`} label="Daily roll-up" />
            <Item to={`${base}/projects`} label="Projects" />
            <Item to={`${base}/forms?m=safety`} label="Safety" />
            <Item to={`${base}/forms`} end label="Forms" />
            <Item to={`${base}/lab`} label="Lab results" />

            {/* The left rail is the company's own modules: only what it signed up for. */}
            {groups.map((g) => (
              <div key={g.label} className="rail-group">
                <div className="dr-side__label">{g.label}</div>
                {g.items.map((m) => {
                  const ic = appIcon(m.module_key);
                  return (
                    <NavLink key={m.module_key} to={`${base}/m/${m.module_key}`} className="dr-side__item" title={m.name}>
                      <span className="dr-appicon" style={{ background: ic.color }}>{ic.initials}</span><span className="rail-text">{m.name}</span>
                    </NavLink>
                  );
                })}
              </div>
            ))}
            {modules.length === 0 && (
              <div className="rail-empty">
                No modules are switched on yet. The ones you pick are saved for your quote and appear here when your plan starts.
                {isAdmin && <> <NavLink to={`${base}/modules`}>See your picks</NavLink></>}
              </div>
            )}

            <div className="rail-group">
              <div className="dr-side__label">Company</div>
              <Item to={`${base}/modules`} label={isAdmin ? 'Plan & modules' : 'Modules'} />
              <Item to={`${base}/connections`} label="Connections" />
              <Item to={`${base}/creator`} label="Creator" />
              <Item to={`${base}/members`} label="Members" />
              {isAdmin && <Item to={`${base}/settings`} label="Security settings" />}
              {isAdmin && <Item to={`${base}/audit`} label="Audit log" />}
            </div>
            {platformAdmin !== 'no' && (
              <div className="rail-group">
                <div className="dr-side__label">Draco staff</div>
                <Item to="/admin" label="Platform admin" />
              </div>
            )}
          </nav>
        )}

        <div className="rail-foot">
          {orgs.filter((o) => o.accessible).length > 1 && (
            <select className="dr-select rail-org" aria-label="Switch organization" value={current?.org_id ?? ''}
              onChange={(e) => { setCurrent(e.target.value); navigate('/'); }}>
              {orgs.filter((o) => o.accessible).map((o) => <option key={o.org_id} value={o.org_id}>{o.org_name}</option>)}
            </select>
          )}
        </div>
      </aside>
      <header className="dr-app__top">
        <button type="button" className="rail-collapse" aria-controls="app-rail" aria-expanded={!railHidden} onClick={toggleRail}
          title={railHidden ? 'Expand the menu' : 'Collapse the menu to icons'}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="1.5" y="2.5" width="15" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M6.5 3v12" stroke="currentColor" strokeWidth="1.5" />{railHidden && <rect x="2.5" y="3.5" width="3.5" height="11" fill="currentColor" opacity=".35" />}</svg>
          <span className="sr-only">{railHidden ? 'Expand the menu' : 'Collapse the menu'}</span>
        </button>
        <span className="dr-app__crumbs">{current?.org_name ?? 'Draco'} / <b>{crumb}</b></span>
        <span className="dr-app__spacer" />
        {current && <StatusMenu />}
        <details className="user-menu">
          <summary aria-label="Account menu">
            <span className="muted small hide-sm">{email}</span>
            <span className="dr-avatar" title={email}>{initials || 'D'}</span>
          </summary>
          <div className="user-menu__pop card" onClick={(e) => { if ((e.target as HTMLElement).closest('a,button')) (e.currentTarget.parentElement as HTMLDetailsElement).open = false; }}>
            <div className="user-menu__who">
              <strong>{fullName || email}</strong>
              <span className={`dr-badge ${currentLevel === 'aal2' ? '' : 'dr-badge--pilot'}`}>
                {currentLevel === 'aal2' ? 'MFA verified' : 'MFA not verified'}
              </span>
            </div>
            <NavLink to="/security">Account security</NavLink>
            <NavLink to="/orgs">All organizations</NavLink>
            <button type="button" onClick={toggleTheme}>Theme: {THEMES.find((x) => x.id === theme)!.label}</button>
            <button type="button" onClick={signOut}>Sign out</button>
          </div>
        </details>
      </header>
      <main className="dr-app__main">{children}</main>
    </div>
  );
}
