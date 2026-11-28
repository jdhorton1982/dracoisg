// Platform admin console: Draco staff switch modules on and off for any company.
// Everything here goes through admin_* functions that check the caller is staff;
// this page only decides what to draw.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, supabase } from '../lib/supabase';
import { useOrg } from '../lib/org';
import { appIcon } from '../lib/apps';
import { COMPANY_AREAS } from '../lib/industries';

type Source = 'comp' | 'contract' | 'trial' | 'subscription';
interface OrgModuleRow { key: string; source: Source; active: boolean; starts_at: string; ends_at: string | null; billed: boolean }
interface AdminOrg {
  id: string; name: string; slug: string; plan_type: 'none' | 'single_app' | 'suite'; created_at: string;
  members: number; owner_email: string | null; industries: string[]; picks: string[]; modules: OrgModuleRow[];
}
interface CatModule { key: string; name: string; category: string; status: string; sort_order: number }

const SOURCE_LABEL: Record<Source, string> = { comp: 'Complimentary', contract: 'Contract', trial: 'Trial', subscription: 'Subscription' };
const PLAN_LABEL: Record<AdminOrg['plan_type'], string> = { none: 'No plan yet', single_app: 'Single app', suite: 'Draco Suite' };

/** On today: active, started, and not past its end date. */
export function isOn(m: OrgModuleRow | undefined, now = Date.now()) {
  return !!m && m.active && Date.parse(m.starts_at) <= now && (!m.ends_at || Date.parse(m.ends_at) > now);
}
const day = (iso: string) => new Date(iso).toLocaleDateString();

export function AdminConsole() {
  const { platformAdmin, current, refreshModules, reload: reloadOrgs } = useOrg();
  const [orgs, setOrgs] = useState<AdminOrg[] | null>(null);
  const [catalog, setCatalog] = useState<CatModule[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [source, setSource] = useState<Exclude<Source, 'subscription'>>('comp');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [o, m] = await Promise.all([
      supabase.rpc('admin_list_orgs'),
      supabase.from('modules').select('key,name,category,status,sort_order').neq('status', 'retired').order('sort_order'),
    ]);
    if (o.error) { setErr(errorText(o.error)); setOrgs([]); return; }
    setOrgs((o.data as AdminOrg[]) ?? []);
    setCatalog((m.data as CatModule[]) ?? []);
  }, []);
  useEffect(() => { if (platformAdmin === 'yes') load(); }, [platformAdmin, load]);

  const org = useMemo(() => orgs?.find((o) => o.id === sel) ?? (orgs?.length === 1 ? orgs[0] : null) ?? null, [orgs, sel]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (orgs ?? []).filter((o) => !t || o.name.toLowerCase().includes(t) || (o.owner_email ?? '').toLowerCase().includes(t));
  }, [orgs, q]);

  if (platformAdmin === 'no') {
    return <div className="pm"><div className="card stack"><h2>Platform admin</h2><p>This page is for Draco staff.</p><Link className="btn" to="/">Back to the dashboard</Link></div></div>;
  }
  if (platformAdmin === 'mfa') {
    return (
      <div className="pm"><div className="card stack">
        <h2>Platform admin</h2>
        <p>Your account has two-step sign-in set up, so this page needs it for this session. Verify your code, then come back.</p>
        <Link className="btn primary" to="/security">Account security</Link>
      </div></div>
    );
  }

  const byKey = new Map((org?.modules ?? []).map((m) => [m.key, m]));
  const onCount = (o: AdminOrg) => o.modules.filter((m) => isOn(m)).length;
  const picksOff = org ? org.picks.filter((k) => !isOn(byKey.get(k)) && catalog.some((c) => c.key === k)) : [];
  const allOn = org ? org.modules.filter((m) => isOn(m)).map((m) => m.key) : [];
  const trialNeedsDate = source === 'trial' && !until;

  async function after(msg: string) {
    await load();
    setNote(msg);
    // The side menu lists the current company's modules: refresh it if that is the one just changed.
    if (org && current?.org_id === org.id) { refreshModules(); await reloadOrgs(); }
  }
  async function switchModules(keys: string[], on: boolean) {
    if (!org || !keys.length) return;
    setBusy(true); setErr(''); setNote('');
    // End of the chosen day, local time: "until the 30th" includes the 30th.
    const ends = on && until ? new Date(`${until}T23:59:59`).toISOString() : null;
    const { data, error } = await supabase.rpc('admin_set_org_modules',
      { p_org: org.id, p_modules: keys, p_on: on, p_source: source, p_ends_at: ends });
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    const n = Array.isArray(data) ? data.length : keys.length;
    await after(`${n} module${n === 1 ? '' : 's'} switched ${on ? 'on' : 'off'} for ${org.name}.`);
  }
  async function setPlan(plan: AdminOrg['plan_type']) {
    if (!org || plan === org.plan_type) return;
    setBusy(true); setErr(''); setNote('');
    const { error } = await supabase.rpc('admin_set_org_plan', { p_org: org.id, p_plan: plan });
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    await after(`${org.name} is now on ${PLAN_LABEL[plan]}.`);
  }

  const order = [...COMPANY_AREAS, 'Quality control', 'Drawing tools'];
  const groups = [...new Set(catalog.map((m) => m.category))]
    .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    .map((label) => ({ label, items: catalog.filter((m) => m.category === label) }));

  return (
    <div className="pm adm">
      <header className="pm-head"><div><h1>Platform admin</h1>
        <span className="muted small">Switch modules on and off for any company. Every change is written to that company's audit log.</span></div></header>

      {orgs === null && <p className="muted">Loading…</p>}
      {err && <p className="error">{err}</p>}
      {note && <p className="adm-note" role="status">{note}</p>}

      {orgs !== null && (
        <div className="adm-grid">
          <aside className="card stack adm-orgs">
            <h2>Companies <span className="muted small">{orgs.length}</span></h2>
            {orgs.length > 6 && <input type="search" placeholder="Search by name or owner" aria-label="Search companies" value={q} onChange={(e) => setQ(e.target.value)} />}
            <div className="adm-orglist">
              {shown.map((o) => (
                <button key={o.id} type="button" className={`adm-org ${org?.id === o.id ? 'on' : ''}`} aria-pressed={org?.id === o.id}
                  onClick={() => { setSel(o.id); setNote(''); setErr(''); }}>
                  <b>{o.name}</b>
                  <span className="muted small">{PLAN_LABEL[o.plan_type]} · {onCount(o)} on · {o.picks.length} picked</span>
                </button>
              ))}
              {shown.length === 0 && <p className="muted small">No company matches.</p>}
            </div>
          </aside>

          {!org && <section className="card"><p className="muted">Choose a company to see its modules.</p></section>}
          {org && (
            <section className="stack adm-detail">
              <div className="card stack">
                <div className="row between">
                  <div>
                    <h2 style={{ margin: 0 }}>{org.name}</h2>
                    <span className="muted small">
                      {org.owner_email ?? 'No owner'} · {org.members} member{org.members === 1 ? '' : 's'} · joined {day(org.created_at)}
                    </span>
                  </div>
                  <label className="adm-field">Plan
                    <select value={org.plan_type} disabled={busy} onChange={(e) => setPlan(e.target.value as AdminOrg['plan_type'])}>
                      {(Object.keys(PLAN_LABEL) as AdminOrg['plan_type'][]).map((p) => <option key={p} value={p}>{PLAN_LABEL[p]}</option>)}
                    </select>
                  </label>
                </div>
                <div className="adm-how">
                  <label className="adm-field">Switch on as
                    <select value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
                      <option value="comp">Complimentary</option>
                      <option value="contract">Contract</option>
                      <option value="trial">Trial</option>
                    </select>
                  </label>
                  <label className="adm-field">{source === 'trial' ? 'Ends on' : 'Ends on (optional)'}
                    <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
                  </label>
                  <div className="row adm-bulk">
                    <button className="btn primary" disabled={busy || !picksOff.length || trialNeedsDate} onClick={() => switchModules(picksOff, true)}>
                      {picksOff.length ? `Switch on the ${picksOff.length} picked` : 'All picks are on'}
                    </button>
                    <button className="btn" disabled={busy || !allOn.length}
                      onClick={() => { if (window.confirm(`Switch off all ${allOn.length} modules for ${org.name}? Their records are kept.`)) switchModules(allOn, false); }}>
                      Switch all off
                    </button>
                  </div>
                </div>
                {trialNeedsDate && <p className="small warn-text">A trial needs an end date.</p>}
                <p className="muted small">
                  The access type and end date apply to modules you switch on from here on. Switching a module off hides it from the company's menu; nothing they entered is deleted.
                </p>
              </div>

              {groups.map((g) => (
                <div key={g.label} className="card stack">
                  <h3 style={{ margin: 0 }}>{g.label}</h3>
                  <ul className="adm-mods">
                    {g.items.map((m) => {
                      const row = byKey.get(m.key); const on = isOn(row); const ic = appIcon(m.key);
                      const expired = !!row && row.active && !!row.ends_at && Date.parse(row.ends_at) <= Date.now();
                      return (
                        <li key={m.key} className={on ? 'on' : ''}>
                          <span className="dr-appicon" style={{ background: ic.color }}>{ic.initials}</span>
                          <div className="adm-mod-name">
                            <b>{m.name}</b>
                            <span className="muted small">
                              {on ? `On · ${SOURCE_LABEL[row!.source]}${row!.ends_at ? ` · until ${day(row!.ends_at)}` : ''}`
                                : expired ? `Ended ${day(row!.ends_at!)}` : row ? 'Switched off' : 'Off'}
                            </span>
                          </div>
                          {org.picks.includes(m.key) && <span className="dr-badge dr-badge--pick">Picked</span>}
                          {m.status === 'development' && <span className="dr-badge dr-badge--pilot">In development</span>}
                          <button className={`btn ${on ? '' : 'primary'}`} disabled={busy || (!on && trialNeedsDate)}
                            aria-label={`${on ? 'Switch off' : 'Switch on'} ${m.name}`}
                            onClick={() => switchModules([m.key], !on)}>{on ? 'Switch off' : 'Switch on'}</button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
