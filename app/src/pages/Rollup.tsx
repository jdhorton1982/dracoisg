import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { loadRollup, shiftDay, summarize, today, type RollItem, type Rollup, type Review } from '../lib/rollup';
import { openPdf, rollupPdf } from '../lib/recordPdf';
import { Kpi } from '../components/PmParts';

const fday = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const ftime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'short' });
export const isManagerRole = (r: OrgRole | null | undefined) => r === 'owner' || r === 'admin' || r === 'manager';

export const actionText = (i: RollItem) => i.count > 1 && i.kind !== 'photo' ? (i.action === 'Logged' ? 'Logged, then edited' : `${i.action} ×${i.count}`) : i.action;

export function OutcomeTag({ o }: { o: RollItem['outcome'] }) {
  if (!o) return null;
  return <span className={`roll-tag roll-tag--${o}`}>{o === 'pass' ? 'Pass' : o === 'fail' ? 'Fail' : 'Pending'}</span>;
}

/** Everything entered on one day, by person and project: the person confirms their day, a manager reviews it. */
export function RollupPage({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  const { session } = useAuth(); const me = session?.user.id ?? '';
  const manager = isManagerRole(myRole);
  const [qs, setQs] = useSearchParams();
  const day = qs.get('d') ?? today();
  const person = manager ? qs.get('u') ?? '' : me;
  const project = qs.get('p') ?? '';
  const [r, setR] = useState<Rollup | null>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState('');
  const set = (k: string, v: string) => { const n = new URLSearchParams(qs); if (v) n.set(k, v); else n.delete(k); setQs(n, { replace: true }); };

  const load = useCallback(async () => { setR(null); const x = await loadRollup(orgId, day); setR(x); if (x.error) setErr(x.error); }, [orgId, day]);
  useEffect(() => { load(); }, [load]);

  const items = useMemo(() => (r?.items ?? []).filter((i) => (!person || i.who === person) && (!project || i.project_id === project)), [r, person, project]);
  const people = useMemo(() => {
    const m = new Map<string, { id: string; name: string; items: RollItem[] }>();
    for (const i of items) { const id = i.who ?? i.whoName; const p = m.get(id) ?? { id, name: i.whoName, items: [] }; p.items.push(i); m.set(id, p); }
    // A manager also sees who has a review on file but nothing in view (e.g. filtered by project).
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const sum = summarize(items);
  const pname = (id: string | null) => { const p = id ? r?.projects.get(id) : null; return p ? `${p.number ? `${p.number} · ` : ''}${p.name}` : 'Company'; };
  const reviewOf = (sid: string, kind: 'self' | 'admin') => r?.reviews.find((x) => x.subject_id === sid && x.kind === kind);
  const allPeople = useMemo(() => [...new Map((r?.items ?? []).filter((i) => i.who).map((i) => [i.who!, i.whoName]))].sort((a, b) => a[1].localeCompare(b[1])), [r]);
  const projectsToday = useMemo(() => [...new Set((r?.items ?? []).map((i) => i.project_id).filter((x): x is string => !!x))], [r]);
  const unreviewed = people.filter((p) => !reviewOf(p.id, 'admin')).length;

  async function review(sid: string, kind: 'self' | 'admin', note: string) {
    setBusy(`${sid}:${kind}`); setErr('');
    const ex = reviewOf(sid, kind);
    const res = ex ? await supabase.from('daily_reviews').update({ note: note || null }).eq('id', ex.id)
      : await supabase.from('daily_reviews').insert({ org_id: orgId, day, subject_id: sid, kind, note: note || null });
    if (res.error) setErr(errorText(res.error)); else await load();
    setBusy('');
  }
  async function pdf() {
    if (!r) return; setBusy('pdf');
    try {
      const { bytes, fileName } = await rollupPdf({ orgId, orgName, day, people: people.map((p) => ({ name: p.name, items: p.items, self: reviewOf(p.id, 'self'), admin: reviewOf(p.id, 'admin') })),
        projectName: pname, names: r.names, filter: [person && r.names.get(person), project && pname(project)].filter(Boolean).join(' · ') });
      openPdf(bytes, fileName);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy('');
  }

  return (
    <div className="pm">
      <header className="pm-head">
        <div><span className="pm-crumb">{orgName}</span><h1>Daily roll-up</h1></div>
        <div className="row"><button className="btn" disabled={!items.length || busy === 'pdf'} onClick={pdf}>{busy === 'pdf' ? 'Building…' : 'PDF'}</button></div>
      </header>
      <p className="muted" style={{ maxWidth: 780 }}>
        Everything entered into Draco on the day: QC records, forms and signatures, photos, documents, project logs and timesheets.
        {manager ? ' Each person confirms their own day; review each person’s day and add a note if something needs fixing.' : ' Check your entries for the day and confirm them; your manager reviews them too.'}
      </p>
      <div className="card roll-bar">
        <button className="btn sm" onClick={() => set('d', shiftDay(day, -1))}>‹ Previous day</button>
        <input type="date" value={day} max={today()} onChange={(e) => set('d', e.target.value || today())} aria-label="Day" />
        <button className="btn sm" disabled={day >= today()} onClick={() => set('d', shiftDay(day, 1))}>Next day ›</button>
        {day !== today() && <button className="link" onClick={() => set('d', '')}>Today</button>}
        {manager && <label>Person<select value={person} onChange={(e) => set('u', e.target.value)}><option value="">Everyone</option>
          {allPeople.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>}
        <label>Project<select value={project} onChange={(e) => set('p', e.target.value)}><option value="">All</option>
          {projectsToday.map((id) => <option key={id} value={id}>{pname(id)}</option>)}</select></label>
      </div>
      <h2 className="roll-day">{fday(day)}</h2>
      {err && <p className="error">{err}</p>}
      {r?.partial && <p className="warn-text small">This day has more activity than one page can show; the busiest entries may be missing.</p>}
      {!r ? <p className="muted">Loading…</p> : <>
        <div className="kpis" style={{ margin: '12px 0' }}>
          <Kpi label="Entries" value={String(sum.entries)} sub={`${sum.projects} project${sum.projects === 1 ? '' : 's'}`} />
          <Kpi label="People" value={String(sum.people)} sub={manager && sum.people ? (unreviewed ? `${unreviewed} not reviewed` : 'All reviewed') : undefined} warn={manager && unreviewed > 0} />
          <Kpi label="Photos" value={String(sum.photos)} sub={`${sum.signatures} signature${sum.signatures === 1 ? '' : 's'}`} />
          <Kpi label="Failed results" value={String(sum.fails)} warn={sum.fails > 0} sub={sum.fails ? 'Listed below in red' : 'None'} />
        </div>
        {!people.length ? <div className="card"><p style={{ margin: 0 }}>Nothing was entered {person === me ? 'by you ' : ''}on this day.</p></div>
          : people.map((p) => <PersonDay key={p.id} p={p} me={me} manager={manager} pname={pname} names={r.names}
            self={reviewOf(p.id, 'self')} admin={reviewOf(p.id, 'admin')} busy={busy} onReview={review} />)}
      </>}
    </div>
  );
}

function PersonDay({ p, me, manager, pname, names, self, admin, busy, onReview }: {
  p: { id: string; name: string; items: RollItem[] }; me: string; manager: boolean; pname: (id: string | null) => string; names: Map<string, string>;
  self?: Review; admin?: Review; busy: string; onReview: (sid: string, kind: 'self' | 'admin', note: string) => void;
}) {
  const mine = p.id === me;
  const [note, setNote] = useState(''); const [open, setOpen] = useState(false);
  const byProject = new Map<string, RollItem[]>(); for (const i of p.items) { const k = i.project_id ?? ''; byProject.set(k, [...(byProject.get(k) ?? []), i]); }
  const canReview = (mine && !!p.id) || (manager && names.has(p.id));
  const kind: 'self' | 'admin' = manager && !mine ? 'admin' : 'self';
  const done = kind === 'self' ? self : admin;
  return (
    <section className="card roll-person">
      <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{p.name} <span className="muted small">{p.items.length} item{p.items.length === 1 ? '' : 's'}</span></h3>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className={`roll-chip${self ? ' roll-chip--ok' : ''}`}>{self ? `Confirmed by ${p.name.split(' ')[0]} ${ftime(self.updated_at)}` : 'Not confirmed by the person'}</span>
          <span className={`roll-chip${admin ? ' roll-chip--ok' : ''}`}>{admin ? `Reviewed by ${names.get(admin.reviewer_id) ?? 'manager'} ${ftime(admin.updated_at)}` : 'Not reviewed'}</span>
          {canReview && (manager || mine) && <button className="btn sm primary" onClick={() => { setNote(done?.note ?? ''); setOpen((o) => !o); }}>
            {done ? 'Edit note' : kind === 'self' ? 'Confirm my day' : 'Mark reviewed'}</button>}
        </div>
      </div>
      {(self?.note || admin?.note) && <div className="roll-notes small">
        {self?.note && <div><b>{p.name.split(' ')[0]}:</b> {self.note}</div>}
        {admin?.note && <div><b>{names.get(admin.reviewer_id) ?? 'Manager'}:</b> {admin.note}</div>}</div>}
      {open && <div className="roll-review">
        <textarea rows={2} value={note} maxLength={2000} placeholder={kind === 'self' ? 'Optional: anything your manager should know about today' : 'Optional: what needs fixing, or a note for the record'} onChange={(e) => setNote(e.target.value)} />
        <div className="row"><button className="btn primary sm" disabled={busy === `${p.id}:${kind}`} onClick={() => { onReview(p.id, kind, note); setOpen(false); }}>
          {kind === 'self' ? 'Confirm' : 'Save review'}</button><button className="btn sm" onClick={() => setOpen(false)}>Cancel</button></div></div>}
      {[...byProject].map(([pid, list]) => (
        <div key={pid} className="roll-proj">
          <h4>{pname(pid || null)}</h4>
          <table className="roll-table">
            <tbody>{list.map((i) => (
              <tr key={i.key} className={i.outcome === 'fail' ? 'roll-fail' : ''}>
                <td className="nowrap muted small">{ftime(i.at)}</td>
                <td className="small">{i.area}</td>
                <td className="small nowrap">{actionText(i)}</td>
                <td>{i.link ? <Link to={i.link}>{i.title || '(untitled)'}</Link> : i.title}{i.detail && <div className="small muted">{i.detail}</div>}</td>
                <td className="right"><OutcomeTag o={i.outcome} /></td>
              </tr>))}</tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
