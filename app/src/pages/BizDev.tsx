import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, money } from '../lib/pm';
import { Kpi, canManage, canWrite } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';
import { CompanyEditor, COMPANY_FIELDS, loadCompanies, type Company } from './Subcontracts';

interface Contact { id: string; company_id: string | null; name: string; title: string | null; email: string | null; phone: string | null; notes: string | null }
interface Opp {
  id: string; name: string; company_id: string | null; contact_id: string | null; stage: string; value: number | null; probability: number | null;
  bid_due: string | null; expected_award: string | null; market: string | null; location: string | null; source: string | null; owner_name: string | null;
  next_step: string | null; next_step_on: string | null; project_id: string | null; estimate_id: string | null; lost_reason: string | null; notes: string | null;
}
const STAGES = ['Lead', 'Qualified', 'Bidding', 'Submitted', 'Won', 'Lost', 'No bid'];
const OPEN = ['Lead', 'Qualified', 'Bidding', 'Submitted'];
const DEFAULT_P: Record<string, number> = { Lead: 10, Qualified: 25, Bidding: 40, Submitted: 50, Won: 100, Lost: 0, 'No bid': 0 };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
type Tab = 'pipeline' | 'list' | 'companies' | 'contacts';

/** Clients and business development: the companies you work with, their people, and the work you're chasing. */
export function BizDevPage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const nav = useNavigate();
  const mgr = canManage(myRole), write = canWrite(myRole);
  const [tab, setTab] = useState<Tab>(mgr ? 'pipeline' : 'companies');
  const [opps, setOpps] = useState<Opp[]>([]); const [cos, setCos] = useState<Company[]>([]); const [contacts, setContacts] = useState<Contact[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [eo, setEo] = useState<Row | null>(null); const [ec, setEc] = useState<Row | null>(null); const [eco, setEco] = useState<Row | null | 'new'>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const [o, c, k] = await Promise.all([mgr ? supabase.from('opportunities').select('*').eq('org_id', orgId).order('bid_due', { nullsFirst: false }) : Promise.resolve({ data: [] }),
      loadCompanies(orgId), supabase.from('contacts').select('*').eq('org_id', orgId).order('name')]);
    setOpps((o.data ?? []) as Opp[]); setCos(c); setContacts((k.data ?? []) as Contact[]); setLoaded(true);
  }, [orgId, mgr]);
  useEffect(() => { load(); }, [load]);
  const coName = (id: string | null) => cos.find((c) => c.id === id)?.company ?? '';
  const open = opps.filter((o) => OPEN.includes(o.stage));
  const weighted = open.reduce((t, o) => t + Number(o.value ?? 0) * (o.probability ?? DEFAULT_P[o.stage] ?? 0) / 100, 0);
  const decided = opps.filter((o) => o.stage === 'Won' || o.stage === 'Lost');
  const winRate = decided.length ? Math.round((opps.filter((o) => o.stage === 'Won').length / decided.length) * 100) : null;
  const dueSoon = open.filter((o) => o.bid_due && o.bid_due >= today() && o.bid_due <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10));
  const followUps = open.filter((o) => o.next_step_on && o.next_step_on <= today());

  const oppFields: Field[] = useMemo(() => [
    { key: 'name', label: 'Opportunity', required: true, placeholder: 'Hovey Station pump replacement' },
    { key: 'company_id', label: 'Client', type: 'select', options: cos.map((c) => ({ value: c.id, label: c.company })), render: (r) => coName(r.company_id as string) || '—' },
    { key: 'contact_id', label: 'Contact', type: 'select', table: false, options: contacts.map((c) => ({ value: c.id, label: `${c.name}${c.company_id ? ` · ${coName(c.company_id)}` : ''}` })) },
    { key: 'stage', label: 'Stage', type: 'select', options: STAGES, required: true },
    { key: 'value', label: 'Value', type: 'money' },
    { key: 'probability', label: 'Win %', type: 'pct', help: 'Leave blank to use the stage default' },
    { key: 'bid_due', label: 'Bid due', type: 'date' },
    { key: 'expected_award', label: 'Expected award', type: 'date', table: false },
    { key: 'market', label: 'Market', type: 'select', table: false, options: ['Oil & gas', 'Pipeline', 'Power', 'Data center', 'Commercial', 'Industrial', 'Civil', 'Residential', 'Government', 'Other'] },
    { key: 'location', label: 'Location', table: false }, { key: 'source', label: 'Source', table: false, placeholder: 'Referral, bid board, repeat client' },
    { key: 'owner_name', label: 'Owner' },
    { key: 'next_step', label: 'Next step', table: false }, { key: 'next_step_on', label: 'Next step on', type: 'date' },
    { key: 'lost_reason', label: 'Lost reason', table: false },
    { key: 'notes', label: 'Notes', type: 'textarea', table: false },
  ], [cos, contacts]); // eslint-disable-line react-hooks/exhaustive-deps
  const contactFields: Field[] = useMemo(() => [
    { key: 'name', label: 'Name', required: true },
    { key: 'company_id', label: 'Company', type: 'select', options: cos.map((c) => ({ value: c.id, label: c.company })), render: (r) => coName(r.company_id as string) || '—' },
    { key: 'title', label: 'Title' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
    { key: 'notes', label: 'Notes', type: 'textarea', table: false },
  ], [cos]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveOpp(r: Row) {
    const { id, ...rest } = r;
    const res = id ? await supabase.from('opportunities').update(rest).eq('id', id) : await supabase.from('opportunities').insert({ ...rest, org_id: orgId });
    if (res.error) return errorText(res.error); setEo(null); await load(); return null;
  }
  async function makeProject(o: Opp) {
    const { data, error } = await supabase.rpc('create_project', { p_org: orgId, p_name: o.name, p_number: null, p_client: coName(o.company_id) || null, p_location: o.location || null, p_industry: null, p_starts: null });
    if (error) { setMsg(errorText(error)); return; }
    const pid = (typeof data === 'string' ? data : (data as { id?: string })?.id) as string;
    await supabase.rpc('update_project_pm', { p_project: pid, p_patch: { phase: 'Awarded', ...(o.value ? { contract_amount: Number(o.value) } : {}) } });
    await supabase.from('opportunities').update({ project_id: pid, stage: 'Won' }).eq('id', o.id);
    nav(`../${pid}`);
  }
  async function saveContact(r: Row) {
    const { id, ...rest } = r;
    const res = id ? await supabase.from('contacts').update(rest).eq('id', id) : await supabase.from('contacts').insert({ ...rest, org_id: orgId });
    if (res.error) return errorText(res.error); setEc(null); await load(); return null;
  }

  return (
    <div className="pm">
      <header className="pm-head"><div><span className="pm-crumb"><Link to="..">Projects</Link></span><h1>Clients &amp; business development</h1></div>
        <div className="row">
          {write && <button className="btn" onClick={() => setEco('new')}>New company</button>}
          {write && <button className="btn" onClick={() => setEc({})}>New contact</button>}
          {mgr && <button className="btn primary" onClick={() => setEo({ stage: 'Lead' })}>New opportunity</button>}
        </div></header>
      {msg && <p className="error">{msg}</p>}
      {mgr && <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Open pipeline" value={money(open.reduce((t, o) => t + Number(o.value ?? 0), 0))} sub={`${open.length} opportunities`} />
        <Kpi label="Weighted" value={money(weighted)} sub="Value × win %" />
        <Kpi label="Win rate" value={winRate == null ? '—' : `${winRate}%`} sub={`${decided.length} decided`} />
        <Kpi label="Bids due in 2 weeks" value={String(dueSoon.length)} warn={dueSoon.length > 0} />
        <Kpi label="Follow-ups due" value={String(followUps.length)} warn={followUps.length > 0} />
      </div>}
      <div className="reg-tabs">
        {(mgr ? [['pipeline', 'Pipeline'], ['list', 'Opportunities'], ['companies', 'Companies'], ['contacts', 'Contacts']] : [['companies', 'Companies'], ['contacts', 'Contacts']] as [Tab, string][])
          .map(([k, l]) => <button key={k} className={`btn sm${tab === k ? ' primary' : ''}`} onClick={() => setTab(k as Tab)}>{l} {k === 'companies' ? `(${cos.length})` : k === 'contacts' ? `(${contacts.length})` : ''}</button>)}
      </div>
      {!loaded ? <p className="muted">Loading…</p> : tab === 'pipeline' ? (
        <div className="biz-board">
          {OPEN.concat(['Won']).map((s) => {
            const col = opps.filter((o) => o.stage === s);
            return (
              <div key={s} className="biz-col">
                <div className="biz-col__head"><b>{s}</b><span className="small muted">{col.length} · {money(col.reduce((t, o) => t + Number(o.value ?? 0), 0))}</span></div>
                {col.map((o) => (
                  <button key={o.id} className="biz-card" onClick={() => setEo(o as unknown as Row)}>
                    <b>{o.name}</b>
                    <span className="small muted">{coName(o.company_id) || 'No client'}{o.value ? ` · ${money(o.value)}` : ''}</span>
                    {o.bid_due && <span className={`small${o.bid_due < today() && s !== 'Won' ? ' warn-text' : ''}`}>Bid due {fdate(o.bid_due)}</span>}
                    {o.next_step && <span className={`small${o.next_step_on && o.next_step_on <= today() ? ' warn-text' : ' muted'}`}>Next: {o.next_step}{o.next_step_on ? ` (${fdate(o.next_step_on)})` : ''}</span>}
                    {s === 'Won' && (o.project_id ? <Link className="small link" to={`../${o.project_id}`} onClick={(e) => e.stopPropagation()}>Open project</Link>
                      : <span className="small link" role="button" onClick={(e) => { e.stopPropagation(); makeProject(o); }}>Create project</span>)}
                  </button>))}
                {!col.length && <p className="small muted" style={{ margin: 4 }}>None</p>}
              </div>);
          })}
        </div>
      ) : tab === 'list' ? (
        <Register rows={opps as unknown as Row[]} fields={oppFields} empty="No opportunities yet." onOpen={(r) => setEo(r)} />
      ) : tab === 'companies' ? (
        <Register rows={cos.map((c) => ({ ...c, contacts: contacts.filter((k) => k.company_id === c.id).length, work: opps.filter((o) => o.company_id === c.id).length })) as unknown as Row[]}
          empty="No companies yet: clients, subcontractors and suppliers all live here." onOpen={(r) => setEco(r)}
          fields={[...COMPANY_FIELDS.filter((f) => f.type !== 'textarea'), { key: 'contacts', label: 'Contacts', type: 'number' }, ...(mgr ? [{ key: 'work', label: 'Opportunities', type: 'number' } as Field] : [])]} />
      ) : (
        <Register rows={contacts as unknown as Row[]} fields={contactFields} empty="No contacts yet." onOpen={(r) => setEc(r)} />
      )}
      {eo && <Editor title={eo.id ? String(eo.name) : 'New opportunity'} fields={oppFields} row={eo} onClose={() => setEo(null)} onSave={saveOpp} wide
        onDelete={eo.id ? async () => { const r = await supabase.from('opportunities').delete().eq('id', eo.id!); if (r.error) return errorText(r.error); setEo(null); await load(); return null; } : undefined}
        extra={eo.id && eo.stage === 'Won' && !eo.project_id ? <p className="small">Won: <button className="link" onClick={() => makeProject(eo as unknown as Opp)}>create the project</button> with this client and value.</p> : undefined} />}
      {ec && <Editor title={ec.id ? String(ec.name) : 'New contact'} fields={contactFields} row={ec} onClose={() => setEc(null)} onSave={saveContact} readOnly={!write}
        onDelete={ec.id && mgr ? async () => { const r = await supabase.from('contacts').delete().eq('id', ec.id!); if (r.error) return errorText(r.error); setEc(null); await load(); return null; } : undefined} />}
      {eco && <CompanyEditor orgId={orgId} type="Client" row={eco === 'new' ? undefined : eco} canDelete={mgr} onClose={() => setEco(null)} onSaved={() => { setEco(null); load(); }} />}
    </div>
  );
}
