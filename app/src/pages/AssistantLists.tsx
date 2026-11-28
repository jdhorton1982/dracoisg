// Review cards for lists an AI assistant sent through the MCP connector. They sit
// at the top of a project's Schedule and Submittals screens until someone adds
// what is right or dismisses the list.
import { useEffect, useMemo, useState } from 'react';
import { errorText, supabase } from '../lib/supabase';
import { fdate, nextNumber, type PmRecord, type Project } from '../lib/pm';
import { decideProposal, loadProposals, numbersFrom, scheduleDates, type Proposal, type SchedItem, type SubItem } from '../lib/proposals';

const CONF = { high: 'Stated', medium: 'Worked out', low: 'Check' } as const;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Shell<T>({ pr, count, noun, nouns, children, questions, onDismiss, canWrite }: {
  pr: Proposal<T>; count: number; noun: string; nouns?: string; children: React.ReactNode; questions: string[]; onDismiss: () => void; canWrite: boolean }) {
  return (
    <details className="card imp-doc" open>
      <summary>
        <b>{pr.title}</b>
        <span className="dr-badge dr-badge--pilot">From your assistant</span>
        <span className="muted small">{plural(count, noun, nouns)} to review · sent {new Date(pr.created_at).toLocaleDateString()}</span>
      </summary>
      <div className="stack">
        {pr.payload.summary && <p style={{ margin: 0 }}>{pr.payload.summary}</p>}
        {children}
        {questions.length > 0 && <div><h4 className="imp-h">To check</h4><ul className="imp-questions small">{questions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}
        {canWrite && <div><button className="btn sm" onClick={onDismiss}>Dismiss this list</button></div>}
      </div>
    </details>
  );
}

/** Proposed schedule activities, on the project's Schedule screen. */
export function ScheduleProposals({ p, existing, canWrite, onAdded }: {
  p: Project; existing: { code: string; finish_on: string }[]; canWrite: boolean; onAdded: (msg: string) => void }) {
  const [list, setList] = useState<Proposal<SchedItem>[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => { let on = true; loadProposals<SchedItem>(p.id, 'schedule').then((l) => { if (on) setList(l); }); return () => { on = false; }; }, [p.id, tick]);
  if (!list.length) return null;
  return <div className="stack" style={{ margin: '12px 0' }}>{list.map((pr) =>
    <ScheduleCard key={pr.id} p={p} pr={pr} existing={existing} canWrite={canWrite} done={(m) => { setTick((t) => t + 1); if (m) onAdded(m); }} />)}</div>;
}

function ScheduleCard({ p, pr, existing, canWrite, done }: { p: Project; pr: Proposal<SchedItem>; existing: { code: string; finish_on: string }[]; canWrite: boolean; done: (msg?: string) => void }) {
  const items = pr.payload.items;
  const have = useMemo(() => new Set(existing.map((e) => e.code.toLowerCase())), [existing]);
  const lastFinish = existing.map((e) => e.finish_on).sort().pop();
  const [startOn, setStartOn] = useState(p.ntp_on ?? '');
  const [edits, setEdits] = useState<Record<string, { start?: string; finish?: string }>>({});
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const worked = useMemo(() => scheduleDates(items, startOn, existing), [items, startOn, existing]);
  const needsStart = items.some((i) => !i.start && !i.finish && (i.duration_days !== null || i.milestone));
  const row = (i: SchedItem) => { const w = worked.get(i.code); const e = edits[i.code] ?? {};
    const start = e.start ?? w?.start ?? '', finish = e.finish ?? w?.finish ?? '';
    return { start, finish, ok: !!start && !!finish && finish >= start, how: e.start !== undefined || e.finish !== undefined ? 'edited' : w?.how ?? 'missing' }; };
  const fresh = items.filter((i) => !have.has(i.code.toLowerCase()));
  const picked = fresh.filter((i) => !off.has(i.code));
  const ready = picked.filter((i) => row(i).ok);

  async function add() {
    setBusy(true); setErr('');
    const base = existing.length * 10;
    const rows = ready.map((i, n) => { const d = row(i);
      return { org_id: p.org_id, project_id: p.id, code: i.code, name: i.name, wbs: i.wbs || null, start_on: d.start, finish_on: d.finish, milestone: i.milestone,
        predecessors: i.predecessors.slice(0, 20), responsible: i.responsible || null, pct_complete: 0, sort: base + (n + 1) * 10,
        notes: [i.note, i.source && `Source: ${i.source}`].filter(Boolean).join(' · ').slice(0, 1000) || null }; });
    const res = await supabase.from('schedule_activities').insert(rows);
    if (res.error) { setBusy(false); setErr(errorText(res.error)); return; }
    try { await decideProposal(pr.id, 'accepted', rows.length); } catch { /* the activities are on the schedule; the list can be dismissed by hand */ }
    setBusy(false); done(`Added ${plural(rows.length, 'activity', 'activities')} to the schedule.`);
  }
  async function dismiss() { setBusy(true); try { await decideProposal(pr.id, 'dismissed'); done(); } catch (e) { setErr(errorText(e)); } setBusy(false); }

  return (
    <Shell pr={pr} count={items.length} noun="activity" nouns="activities" questions={pr.payload.questions} onDismiss={dismiss} canWrite={canWrite}>
      {needsStart && (
        <div className="small imp-start">
          <span>Some activities give a duration, not dates. Start the first of them on</span>
          <input type="date" aria-label="Schedule start date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
          <span className="muted">Dates are worked out in calendar days from each activity's predecessors{lastFinish ? `; the schedule now ends ${fdate(lastFinish)}` : ''}.</span>
        </div>)}
      <div className="pm-table imp-table"><table>
        <thead><tr><th><span className="sr-only">Add</span></th><th>ID</th><th>Activity</th><th>Start</th><th>Finish</th><th>After</th><th>Responsible</th><th>From the document</th></tr></thead>
        <tbody>{items.map((i) => { const dup = have.has(i.code.toLowerCase()); const d = row(i);
          return (
            <tr key={i.code} className={dup ? 'added' : ''}>
              <td><input type="checkbox" aria-label={`Add ${i.code}`} disabled={dup || !canWrite} checked={!dup && !off.has(i.code)}
                onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(i.code); else n.add(i.code); return n; })} /></td>
              <td className="mono">{i.code}</td>
              <td>{i.milestone ? '◆ ' : ''}{i.name}{i.wbs && <div className="small muted">{i.wbs}</div>}
                {dup && <div className="small muted">This ID is already on the schedule</div>}
                {i.note && <div className="small muted">{i.note}</div>}</td>
              <td><input type="date" aria-label={`Start of ${i.code}`} disabled={dup || !canWrite} className={!dup && !d.start ? 'imp-missing' : ''} value={d.start}
                onChange={(e) => setEdits((x) => ({ ...x, [i.code]: { ...x[i.code], start: e.target.value } }))} /></td>
              <td><input type="date" aria-label={`Finish of ${i.code}`} disabled={dup || !canWrite} className={!dup && (!d.finish || (d.start && d.finish < d.start)) ? 'imp-missing' : ''} value={d.finish}
                onChange={(e) => setEdits((x) => ({ ...x, [i.code]: { ...x[i.code], finish: e.target.value } }))} />
                {!dup && <div className="small muted">{d.how === 'stated' ? 'As stated' : d.how === 'worked' ? `Worked out${i.duration_days !== null ? ` · ${plural(i.duration_days, 'day')}` : ''}` : d.how === 'edited' ? 'Your date' : 'Needs dates'}</div>}</td>
              <td className="mono small">{i.predecessors.join(', ')}</td>
              <td>{i.responsible}</td>
              <td className="small"><span className={`imp-conf imp-conf--${i.confidence}`}>{CONF[i.confidence]}</span> {i.source}</td>
            </tr>); })}
        </tbody></table></div>
      {err && <p className="error">{err}</p>}
      {canWrite && <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={busy || !ready.length} onClick={add}>{busy ? 'Adding…' : `Add ${plural(ready.length, 'activity', 'activities')} to the schedule`}</button>
        {picked.length > ready.length && <span className="small warn-text">{plural(picked.length - ready.length, 'ticked activity needs', 'ticked activities need')} dates and will be left out.</span>}
        {fresh.length < items.length && <span className="small muted">{plural(items.length - fresh.length, 'ID is', 'IDs are')} already on the schedule.</span>}
      </div>}
    </Shell>
  );
}

/** A proposed submittal register, on the project's Submittals log. */
export function SubmittalProposals({ p, rows, canWrite, onAdded }: { p: Project; rows: PmRecord[]; canWrite: boolean; onAdded: (msg: string) => void }) {
  const [list, setList] = useState<Proposal<SubItem>[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => { let on = true; loadProposals<SubItem>(p.id, 'submittals').then((l) => { if (on) setList(l); }); return () => { on = false; }; }, [p.id, tick]);
  if (!list.length) return null;
  return <div className="stack" style={{ margin: '12px 0' }}>{list.map((pr) =>
    <SubmittalCard key={pr.id} p={p} pr={pr} rows={rows} canWrite={canWrite} done={(m) => { setTick((t) => t + 1); if (m) onAdded(m); }} />)}</div>;
}

const subKey = (spec: string, title: string) => `${spec.replace(/\s+/g, '')}|${title.trim().toLowerCase()}`;

function SubmittalCard({ p, pr, rows, canWrite, done }: { p: Project; pr: Proposal<SubItem>; rows: PmRecord[]; canWrite: boolean; done: (msg?: string) => void }) {
  const items = pr.payload.items;
  const have = useMemo(() => new Set(rows.map((r) => subKey(r.data?.spec ?? '', r.title ?? ''))), [rows]);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const dup = (i: SubItem) => have.has(subKey(i.spec, i.title));
  const picked = items.map((i, n) => ({ i, n })).filter(({ i, n }) => !dup(i) && !off.has(n));

  async function add() {
    setBusy(true); setErr('');
    const nums = numbersFrom(nextNumber(rows), picked.length);
    const ins = picked.map(({ i }, k) => ({ org_id: p.org_id, project_id: p.id, kind: 'submittal', number: nums[k]!, rev: '0', title: i.title.slice(0, 300), status: 'Not Submitted',
      due_on: i.required || null, data: Object.fromEntries(Object.entries({ spec: i.spec, para: i.para, type: i.type, approval: i.review, sub: i.sub, needBy: i.need_by,
        notes: [i.note, i.source && `Source: ${i.source}`].filter(Boolean).join(' · ') }).filter(([, v]) => v)) }));
    const res = await supabase.from('pm_records').insert(ins);
    if (res.error) { setBusy(false); setErr(errorText(res.error)); return; }
    try { await decideProposal(pr.id, 'accepted', ins.length); } catch { /* the submittals exist; the list can be dismissed by hand */ }
    setBusy(false); done(`Created ${plural(ins.length, 'submittal')}, numbered ${nums[0]}${nums.length > 1 ? ` to ${nums[nums.length - 1]}` : ''}.`);
  }
  async function dismiss() { setBusy(true); try { await decideProposal(pr.id, 'dismissed'); done(); } catch (e) { setErr(errorText(e)); } setBusy(false); }
  const nDup = items.filter(dup).length;

  return (
    <Shell pr={pr} count={items.length} noun="submittal" questions={pr.payload.questions} onDismiss={dismiss} canWrite={canWrite}>
      <div className="pm-table imp-table"><table>
        <thead><tr><th><span className="sr-only">Create</span></th><th>Spec</th><th>Submittal</th><th>Type</th><th>Review</th><th>Submit by</th><th>From the document</th></tr></thead>
        <tbody>{items.map((i, n) => { const d = dup(i);
          return (
            <tr key={n} className={d ? 'added' : ''}>
              <td><input type="checkbox" aria-label={`Create ${i.title}`} disabled={d || !canWrite} checked={!d && !off.has(n)}
                onChange={(e) => setOff((s) => { const x = new Set(s); if (e.target.checked) x.delete(n); else x.add(n); return x; })} /></td>
              <td className="mono">{i.spec}{i.para && <div className="small muted">{i.para}</div>}</td>
              <td>{i.title}{i.sub && <div className="small muted">{i.sub}</div>}{d && <div className="small muted">Already in the log</div>}{i.note && <div className="small muted">{i.note}</div>}</td>
              <td>{i.type}</td><td>{i.review}</td>
              <td>{i.required ? fdate(i.required) : <span className="muted">Not stated</span>}</td>
              <td className="small"><span className={`imp-conf imp-conf--${i.confidence}`}>{CONF[i.confidence]}</span> {i.source}</td>
            </tr>); })}
        </tbody></table></div>
      {err && <p className="error">{err}</p>}
      {canWrite && <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={busy || !picked.length} onClick={add}>{busy ? 'Creating…' : `Create ${plural(picked.length, 'submittal')}`}</button>
        {nDup > 0 && <span className="small muted">{plural(nDup, 'is', 'are')} already in the log.</span>}
      </div>}
    </Shell>
  );
}
