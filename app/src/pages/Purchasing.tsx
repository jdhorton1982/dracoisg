import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, money, type Project } from '../lib/pm';
import { poTotal, type PoLine, type PurchaseOrder } from '../lib/jobcost';
import { Kpi, Modal, ProjectHeader, Status, canManage, canWrite } from '../components/PmParts';
import { Register, type Row } from '../components/Register';
import { loadCompanies, type Company } from './Subcontracts';
import { openPdf } from '../lib/recordPdf';
import { purchaseOrderPdf } from '../lib/businessPdf';

interface RcLine { line: number; item?: string; description: string; qty: number; unit?: string; condition: string; heat_no?: string }
interface Receipt { id: string; po_id: string | null; received_on: string; packing_slip: string | null; carrier: string | null; lines: RcLine[]; location: string | null; notes: string | null; created_by: string | null }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const N = (v: unknown) => { const x = Number(String(v ?? '').replace(/[$,]/g, '')); return isNaN(x) ? 0 : x; };

/** Received quantity per PO line, from every receipt against the PO. */
function receivedBy(po: PurchaseOrder, rcs: Receipt[]) {
  const got = po.lines.map(() => 0);
  for (const r of rcs.filter((x) => x.po_id === po.id)) for (const l of r.lines) if (got[l.line] != null) got[l.line] += N(l.qty);
  return got;
}
function receiveState(po: PurchaseOrder, rcs: Receipt[]) {
  if (po.status === 'Draft' || po.status === 'Void' || po.status === 'Closed') return po.status;
  const got = receivedBy(po, rcs);
  if (!got.some((g) => g > 0)) return 'Issued';
  return po.lines.every((l, i) => got[i]! >= N(l.qty)) ? 'Received' : 'Partly received';
}

/** Purchase orders and material receiving on the job. */
export function PurchasingPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const [pos, setPos] = useState<PurchaseOrder[] | null>(null); const [rcs, setRcs] = useState<Receipt[]>([]); const [cos, setCos] = useState<Company[]>([]);
  const [tab, setTab] = useState<'po' | 'rc'>('po');
  const [po, setPo] = useState<PurchaseOrder | 'new' | null>(null); const [rc, setRc] = useState<Receipt | 'new' | null>(null);
  const mgr = canManage(myRole), write = canWrite(myRole);
  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([supabase.from('purchase_orders').select('*').eq('project_id', p.id).order('number'),
      supabase.from('material_receipts').select('*').eq('project_id', p.id).order('received_on', { ascending: false }), loadCompanies(p.org_id)]);
    setPos((a.data ?? []) as PurchaseOrder[]); setRcs((b.data ?? []) as Receipt[]); setCos(c);
  }, [p.id, p.org_id]);
  useEffect(() => { load(); }, [load]);
  const list = pos ?? [];
  const open = list.filter((x) => ['Issued', 'Partly received'].includes(receiveState(x, rcs)));
  const late = open.filter((x) => x.need_by && x.need_by < today());
  const vendorOf = (x: PurchaseOrder) => cos.find((c) => c.id === x.company_id)?.company ?? x.vendor ?? '';
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Purchasing & receiving">
        {mgr && <button className="btn" onClick={() => setPo('new')}>New purchase order</button>}
        {write && <button className="btn primary" onClick={() => setRc('new')}>Receive material</button>}
      </ProjectHeader>
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Purchase orders" value={String(list.filter((x) => x.status !== 'Void').length)} sub={`${open.length} waiting on delivery`} />
        <Kpi label="Committed" value={money(list.filter((x) => x.status !== 'Draft' && x.status !== 'Void').reduce((t, x) => t + poTotal(x), 0))} />
        <Kpi label="Late deliveries" value={String(late.length)} warn={late.length > 0} sub="Past the need-by date" />
        <Kpi label="Receipts" value={String(rcs.length)} sub={rcs[0] ? `Last ${fdate(rcs[0].received_on)}` : undefined} />
      </div>
      <div className="reg-tabs">
        <button className={`btn sm${tab === 'po' ? ' primary' : ''}`} onClick={() => setTab('po')}>Purchase orders</button>
        <button className={`btn sm${tab === 'rc' ? ' primary' : ''}`} onClick={() => setTab('rc')}>Receiving log</button>
      </div>
      {pos === null ? <p className="muted">Loading…</p> : tab === 'po' ? (
        <Register rows={list.map((x) => ({ ...x, vendorName: vendorOf(x), total: poTotal(x), state: receiveState(x, rcs) })) as unknown as Row[]}
          empty="No purchase orders on this job yet." onOpen={(r) => setPo(list.find((x) => x.id === r.id)!)}
          rowClass={(r) => (r.need_by && String(r.need_by) < today() && ['Issued', 'Partly received'].includes(String(r.state)) ? 'late' : '')}
          fields={[{ key: 'number', label: 'PO' }, { key: 'vendorName', label: 'Vendor' }, { key: 'code', label: 'Cost code' },
            { key: 'need_by', label: 'Need by', type: 'date' }, { key: 'state', label: 'Status', render: (r) => <Status s={String(r.state)} /> }, { key: 'total', label: 'Total', type: 'money' }]} />
      ) : (
        <Register rows={rcs.map((r) => ({ ...r, poNo: list.find((x) => x.id === r.po_id)?.number ?? 'No PO', items: r.lines.map((l) => `${l.qty} ${l.unit ?? ''} ${l.description}`.trim()).join('; '),
          damaged: r.lines.filter((l) => l.condition !== 'Good').length })) as unknown as Row[]}
          empty="Nothing received on this job yet." onOpen={(r) => setRc(rcs.find((x) => x.id === r.id)!)}
          fields={[{ key: 'received_on', label: 'Received', type: 'date' }, { key: 'poNo', label: 'PO' }, { key: 'packing_slip', label: 'Packing slip' },
            { key: 'items', label: 'Items' }, { key: 'damaged', label: 'Exceptions', render: (r) => Number(r.damaged) ? <b className="warn-text">{String(r.damaged)}</b> : 'None' }]} />
      )}
      {po && <PoEditor p={p} po={po === 'new' ? null : po} cos={cos} next={`PO-${String(list.length + 1).padStart(3, '0')}`} readOnly={!mgr}
        got={po !== 'new' ? receivedBy(po, rcs) : []} onClose={() => setPo(null)} onSaved={() => { setPo(null); load(); }} vendorOf={vendorOf} />}
      {rc && <ReceiptEditor p={p} rc={rc === 'new' ? null : rc} pos={list.filter((x) => x.status !== 'Draft' && x.status !== 'Void')} rcs={rcs} readOnly={!write}
        onClose={() => setRc(null)} onSaved={() => { setRc(null); load(); }} canDelete={mgr} />}
    </div>
  );
}

function PoEditor({ p, po, cos, next, readOnly, got, onClose, onSaved, vendorOf }: { p: Project; po: PurchaseOrder | null; cos: Company[]; next: string; readOnly: boolean; got: number[];
  onClose: () => void; onSaved: () => void; vendorOf: (x: PurchaseOrder) => string }) {
  const [v, setV] = useState<PurchaseOrder>(po ?? { id: '', project_id: p.id, company_id: null, number: next, vendor: '', code: '', status: 'Draft', issued_on: null, need_by: null,
    ship_to: p.location ?? '', lines: [{ description: '', qty: 1, unit: 'ea', unit_price: 0 }], tax: 0, freight: 0, notes: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = <K extends keyof PurchaseOrder>(k: K, x: PurchaseOrder[K]) => setV((o) => ({ ...o, [k]: x }));
  const setLine = (i: number, k: keyof PoLine, x: string) => set('lines', v.lines.map((l, j) => (j === i ? { ...l, [k]: k === 'qty' || k === 'unit_price' ? (x as unknown as number) : x } : l)));
  const clean = (): PurchaseOrder => ({ ...v, lines: v.lines.filter((l) => l.description.trim()).map((l) => ({ ...l, qty: N(l.qty), unit_price: N(l.unit_price) })), tax: N(v.tax), freight: N(v.freight) });
  async function save(status?: PurchaseOrder['status']) {
    const c = clean(); if (!c.number.trim()) { setErr('Enter a PO number.'); return; } if (!c.lines.length) { setErr('Add at least one line.'); return; }
    setBusy(true);
    const row = { number: c.number, company_id: c.company_id || null, vendor: c.vendor || null, code: c.code || null, status: status ?? c.status, issued_on: status === 'Issued' && !c.issued_on ? today() : c.issued_on || null,
      need_by: c.need_by || null, ship_to: c.ship_to || null, lines: c.lines, tax: c.tax, freight: c.freight, notes: c.notes || null };
    const res = po ? await supabase.from('purchase_orders').update(row).eq('id', po.id) : await supabase.from('purchase_orders').insert({ ...row, org_id: p.org_id, project_id: p.id });
    setBusy(false); if (res.error) setErr(errorText(res.error)); else onSaved();
  }
  const total = poTotal(clean());
  return (
    <Modal title={po ? `Purchase order ${po.number}` : 'New purchase order'} onClose={onClose} wide>
      <div className="reg-form">
        <label><span>PO number *</span><input value={v.number} disabled={readOnly} onChange={(e) => set('number', e.target.value)} /></label>
        <label><span>Vendor</span><select value={v.company_id ?? ''} disabled={readOnly} onChange={(e) => set('company_id', e.target.value || null)}>
          <option value="">— type below —</option>{cos.filter((c) => c.type !== 'Client').map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}</select></label>
        {!v.company_id && <label><span>Vendor name</span><input value={v.vendor ?? ''} disabled={readOnly} onChange={(e) => set('vendor', e.target.value)} /></label>}
        <label><span>Cost code</span><input value={v.code ?? ''} disabled={readOnly} onChange={(e) => set('code', e.target.value)} /></label>
        <label><span>Need by</span><input type="date" value={v.need_by ?? ''} disabled={readOnly} onChange={(e) => set('need_by', e.target.value)} /></label>
        <label><span>Status</span><select value={v.status} disabled={readOnly} onChange={(e) => set('status', e.target.value as PurchaseOrder['status'])}>
          {['Draft', 'Issued', 'Partly received', 'Received', 'Closed', 'Void'].map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="reg-full"><span>Ship to</span><input value={v.ship_to ?? ''} disabled={readOnly} onChange={(e) => set('ship_to', e.target.value)} /></label>
      </div>
      <table className="roll-table" style={{ marginTop: 12 }}>
        <thead><tr><th>Item</th><th>Description</th><th>Qty</th><th>Unit</th><th>Unit price</th><th className="num">Amount</th>{po && <th className="num">Received</th>}<th /></tr></thead>
        <tbody>{v.lines.map((l, i) => (
          <tr key={i}>
            <td style={{ width: 90 }}><input value={l.item ?? ''} disabled={readOnly} onChange={(e) => setLine(i, 'item', e.target.value)} aria-label="Item" /></td>
            <td><input value={l.description} disabled={readOnly} onChange={(e) => setLine(i, 'description', e.target.value)} aria-label="Description" /></td>
            <td style={{ width: 70 }}><input inputMode="decimal" value={String(l.qty)} disabled={readOnly} onChange={(e) => setLine(i, 'qty', e.target.value)} aria-label="Quantity" /></td>
            <td style={{ width: 60 }}><input value={l.unit ?? ''} disabled={readOnly} onChange={(e) => setLine(i, 'unit', e.target.value)} aria-label="Unit" /></td>
            <td style={{ width: 100 }}><input inputMode="decimal" value={String(l.unit_price)} disabled={readOnly} onChange={(e) => setLine(i, 'unit_price', e.target.value)} aria-label="Unit price" /></td>
            <td className="num">{money(N(l.qty) * N(l.unit_price), 2)}</td>
            {po && <td className="num">{got[i] ?? 0}</td>}
            <td style={{ width: 30 }}>{!readOnly && <button className="link danger" onClick={() => set('lines', v.lines.filter((_, j) => j !== i))} aria-label="Remove line">✕</button>}</td>
          </tr>))}</tbody>
      </table>
      {!readOnly && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => set('lines', [...v.lines, { description: '', qty: 1, unit: 'ea', unit_price: 0 }])}>Add line</button>}
      <div className="reg-form" style={{ marginTop: 10 }}>
        <label><span>Tax</span><input inputMode="decimal" value={String(v.tax)} disabled={readOnly} onChange={(e) => set('tax', e.target.value as unknown as number)} /></label>
        <label><span>Freight</span><input inputMode="decimal" value={String(v.freight)} disabled={readOnly} onChange={(e) => set('freight', e.target.value as unknown as number)} /></label>
        <label><span>Total</span><input value={money(total, 2)} disabled /></label>
        <label className="reg-full"><span>Notes / terms</span><textarea rows={2} value={v.notes ?? ''} disabled={readOnly} onChange={(e) => set('notes', e.target.value)} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="row between" style={{ marginTop: 12 }}>
        <div>{po && !readOnly && <button className="btn danger" disabled={busy} onClick={async () => { if (!confirm('Delete this purchase order?')) return; const r = await supabase.from('purchase_orders').delete().eq('id', po.id); if (r.error) setErr(errorText(r.error)); else onSaved(); }}>Delete</button>}</div>
        <div className="row">
          {po && <button className="btn" onClick={async () => { const o = await purchaseOrderPdf(p, clean(), vendorOf(clean())); openPdf(o.bytes, o.fileName); }}>PDF</button>}
          {!readOnly && v.status === 'Draft' && <button className="btn" disabled={busy} onClick={() => save('Issued')}>Save & issue</button>}
          {!readOnly && <button className="btn primary" disabled={busy} onClick={() => save()}>Save</button>}
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}

function ReceiptEditor({ p, rc, pos, rcs, readOnly, onClose, onSaved, canDelete }: { p: Project; rc: Receipt | null; pos: PurchaseOrder[]; rcs: Receipt[]; readOnly: boolean;
  onClose: () => void; onSaved: () => void; canDelete: boolean }) {
  const [v, setV] = useState<Receipt>(rc ?? { id: '', po_id: null, received_on: today(), packing_slip: '', carrier: '', lines: [], location: '', notes: '', created_by: null });
  const [err, setErr] = useState('');
  const po = useMemo(() => pos.find((x) => x.id === v.po_id), [pos, v.po_id]);
  const got = po ? receivedBy(po, rcs.filter((r) => r.id !== v.id)) : [];
  const set = <K extends keyof Receipt>(k: K, x: Receipt[K]) => setV((o) => ({ ...o, [k]: x }));
  function pickPo(id: string) {
    const x = pos.find((y) => y.id === id);
    const prev = x ? receivedBy(x, rcs.filter((r) => r.id !== v.id)) : [];
    set('po_id', id || null);
    set('lines', x ? x.lines.map((l, i) => ({ line: i, item: l.item, description: l.description, unit: l.unit, qty: Math.max(0, N(l.qty) - (prev[i] ?? 0)), condition: 'Good', heat_no: '' })) : []);
  }
  const setLine = (i: number, k: keyof RcLine, x: string) => set('lines', v.lines.map((l, j) => (j === i ? { ...l, [k]: x } : l)));
  async function save() {
    const lines = v.lines.map((l) => ({ ...l, qty: N(l.qty) })).filter((l) => l.qty > 0 || l.description.trim());
    if (!lines.length) { setErr('Enter at least one item received.'); return; }
    const row = { po_id: v.po_id, received_on: v.received_on, packing_slip: v.packing_slip || null, carrier: v.carrier || null, lines, location: v.location || null, notes: v.notes || null };
    const res = rc ? await supabase.from('material_receipts').update(row).eq('id', rc.id) : await supabase.from('material_receipts').insert({ ...row, org_id: p.org_id, project_id: p.id });
    if (res.error) setErr(errorText(res.error)); else onSaved();
  }
  return (
    <Modal title={rc ? `Receipt ${fdate(rc.received_on)}` : 'Receive material'} onClose={onClose} wide>
      <div className="reg-form">
        <label><span>Against PO</span><select value={v.po_id ?? ''} disabled={readOnly || !!rc} onChange={(e) => pickPo(e.target.value)}>
          <option value="">No PO (enter items below)</option>{pos.map((x) => <option key={x.id} value={x.id}>{x.number}{x.vendor ? ` · ${x.vendor}` : ''}</option>)}</select></label>
        <label><span>Received on</span><input type="date" value={v.received_on} disabled={readOnly} onChange={(e) => set('received_on', e.target.value)} /></label>
        <label><span>Packing slip</span><input value={v.packing_slip ?? ''} disabled={readOnly} onChange={(e) => set('packing_slip', e.target.value)} /></label>
        <label><span>Carrier</span><input value={v.carrier ?? ''} disabled={readOnly} onChange={(e) => set('carrier', e.target.value)} /></label>
        <label><span>Stored at</span><input value={v.location ?? ''} disabled={readOnly} placeholder="Laydown yard, row C" onChange={(e) => set('location', e.target.value)} /></label>
      </div>
      <table className="roll-table" style={{ marginTop: 12 }}>
        <thead><tr><th>Description</th>{po && <th className="num">Ordered</th>}{po && <th className="num">Already in</th>}<th>Qty received</th><th>Unit</th><th>Condition</th><th>Heat / lot no.</th><th /></tr></thead>
        <tbody>{v.lines.map((l, i) => (
          <tr key={i}>
            <td>{po ? l.description : <input value={l.description} disabled={readOnly} onChange={(e) => setLine(i, 'description', e.target.value)} aria-label="Description" />}</td>
            {po && <td className="num">{po.lines[l.line]?.qty ?? ''}</td>}{po && <td className="num">{got[l.line] ?? 0}</td>}
            <td style={{ width: 90 }}><input inputMode="decimal" value={String(l.qty)} disabled={readOnly} onChange={(e) => setLine(i, 'qty', e.target.value)} aria-label="Quantity received" /></td>
            <td style={{ width: 60 }}>{po ? l.unit : <input value={l.unit ?? ''} disabled={readOnly} onChange={(e) => setLine(i, 'unit', e.target.value)} aria-label="Unit" />}</td>
            <td style={{ width: 130 }}><select value={l.condition} disabled={readOnly} onChange={(e) => setLine(i, 'condition', e.target.value)} aria-label="Condition">
              {['Good', 'Damaged', 'Short', 'Wrong item', 'Missing paperwork'].map((c) => <option key={c}>{c}</option>)}</select></td>
            <td style={{ width: 120 }}><input value={l.heat_no ?? ''} disabled={readOnly} onChange={(e) => setLine(i, 'heat_no', e.target.value)} aria-label="Heat or lot number" /></td>
            <td style={{ width: 30 }}>{!readOnly && !po && <button className="link danger" onClick={() => set('lines', v.lines.filter((_, j) => j !== i))} aria-label="Remove">✕</button>}</td>
          </tr>))}</tbody>
      </table>
      {!readOnly && !po && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => set('lines', [...v.lines, { line: v.lines.length, description: '', qty: 1, unit: 'ea', condition: 'Good' }])}>Add item</button>}
      <label className="reg-full" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10, fontSize: 12 }}><span className="muted">Notes</span>
        <textarea rows={2} value={v.notes ?? ''} disabled={readOnly} onChange={(e) => set('notes', e.target.value)} /></label>
      {err && <p className="error">{err}</p>}
      <div className="row between" style={{ marginTop: 12 }}>
        <div>{rc && canDelete && <button className="btn danger" onClick={async () => { if (!confirm('Delete this receipt?')) return; const r = await supabase.from('material_receipts').delete().eq('id', rc.id); if (r.error) setErr(errorText(r.error)); else onSaved(); }}>Delete</button>}</div>
        <div className="row">{!readOnly && <button className="btn primary" onClick={save}>Save receipt</button>}<button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}
