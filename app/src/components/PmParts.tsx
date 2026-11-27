import { useEffect, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { OrgRole } from '../lib/supabase';
import type { Project } from '../lib/pm';

export const canManage = (r: OrgRole | null) => r === 'owner' || r === 'admin' || r === 'manager';
export const canWrite = (r: OrgRole | null) => canManage(r) || r === 'inspector';

export function ProjectHeader({ p, title, children }: { p: Project; title?: string; children?: ReactNode }) {
  const { orgId } = useParams();
  const base = `/org/${orgId}/projects`;
  return (
    <header className="pm-head">
      <div>
        <span className="pm-crumb"><Link to={base}>Projects</Link>{title && <> · <Link to={`${base}/${p.id}`}>{p.number || p.name}</Link></>}</span>
        <h1>{title ?? p.name}</h1>
        {!title && <span className="small muted">{[p.number, p.client, p.location].filter(Boolean).join(' · ')}</span>}
      </div>
      <div className="row">{children}</div>
    </header>
  );
}

export function Kpi({ label, value, sub, warn }: { label: string; value: string; sub?: ReactNode; warn?: boolean }) {
  return <div className="card dr-kpi pm-kpi"><small>{label}</small><strong className={warn ? 'warn-text' : ''}>{value}</strong>{sub && <em>{sub}</em>}</div>;
}
export function Phase({ p }: { p: string }) {
  return <span className={'pm-pill pm-pill--' + p.toLowerCase().replace(/\s/g, '')}>{p}</span>;
}
export function Status({ s, late }: { s: string; late?: boolean }) {
  const good = ['Approved', 'Approved as Noted', 'Closed', 'Executed', 'Verified', 'Complete', 'Answered', 'Paid', 'Submitted', 'Acknowledged', 'Issued'];
  const bad = ['Rejected', 'Resubmit', 'Void'];
  const tone = late ? 'bad' : bad.includes(s) ? 'bad' : good.includes(s) ? 'good' : 'open';
  return <span className={'pm-status pm-status--' + tone}>{s}{late ? ' · late' : ''}</span>;
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="pm-modal" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className={'pm-modal__box' + (wide ? ' pm-modal__box--wide' : '')} onClick={(e) => e.stopPropagation()}>
        <div className="row between pm-modal__head"><h2>{title}</h2><button className="btn sm" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}
