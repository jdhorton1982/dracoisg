import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../lib/auth';

export function Shell({ children }: { children: ReactNode }) {
  const { session, currentLevel, signOut } = useAuth();
  return (
    <div className="shell">
      <aside className="rail">
        <Link to="/" className="brand">
          <span className="brand-mark">D</span>
          <span className="brand-text">Draco</span>
        </Link>
        <nav>
          <NavLink to="/" end>Organizations</NavLink>
          <NavLink to="/security">Account security</NavLink>
        </nav>
        <div className="rail-foot">
          <div className="muted small">{session?.user.email}</div>
          <div className={`badge ${currentLevel === 'aal2' ? 'ok' : 'warn'}`}>
            {currentLevel === 'aal2' ? 'MFA verified' : 'MFA not verified'}
          </div>
          <button className="link" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
