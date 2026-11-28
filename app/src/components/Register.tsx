// A register: a searchable table of records with an editor, used by the
// business modules (budget lines, costs, subcontracts, equipment, training,
// contacts, opportunities...). Columns describe both the table and the form.
import { useMemo, useState, type ReactNode } from 'react';
import { Modal } from './PmParts';
import { fdate, money } from '../lib/pm';

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'check' | 'pct';
export interface Field {
  key: string; label: string; type?: FieldType; options?: (string | { value: string; label: string })[];
  required?: boolean; table?: boolean; form?: boolean; half?: boolean; help?: string; placeholder?: string;
  render?: (row: Row) => ReactNode;
}
export type Row = Record<string, unknown> & { id?: string };

const optVal = (o: Field['options'] extends (infer T)[] | undefined ? T : never) => (typeof o === 'string' ? o : o.value);
const optLabel = (f: Field, v: unknown) => {
  const o = f.options?.find((x) => optVal(x) === v);
  return o ? (typeof o === 'string' ? o : o.label) : (v as string) ?? '';
};

export function cell(f: Field, r: Row): ReactNode {
  if (f.render) return f.render(r);
  const v = r[f.key];
  if (v == null || v === '') return <span className="muted">—</span>;
  switch (f.type) {
    case 'money': return money(Number(v), 2);
    case 'date': return fdate(String(v));
    case 'check': return v ? 'Yes' : 'No';
    case 'pct': return `${Number(v)}%`;
    case 'select': return optLabel(f, v) || '—';
    default: return String(v);
  }
}

export function Register({ rows, fields, onOpen, empty, search = true, footer, rowClass, actions }: {
  rows: Row[]; fields: Field[]; onOpen?: (r: Row) => void; empty: string; search?: boolean; footer?: ReactNode;
  rowClass?: (r: Row) => string; actions?: (r: Row) => ReactNode;
}) {
  const [q, setQ] = useState('');
  const cols = fields.filter((f) => f.table !== false);
  const shown = useMemo(() => !q ? rows : rows.filter((r) => cols.some((f) => String(f.type === 'select' ? optLabel(f, r[f.key]) : r[f.key] ?? '').toLowerCase().includes(q.toLowerCase()))), [rows, q, cols]);
  return (
    <>
      {search && rows.length > 6 && <div className="pm-toolbar"><input type="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /><span className="small muted">{shown.length} of {rows.length}</span></div>}
      {!rows.length ? <div className="card center"><p className="muted" style={{ margin: 0 }}>{empty}</p></div> : (
        <div className="pm-table card">
          <table>
            <thead><tr>{cols.map((f) => <th key={f.key} className={f.type === 'money' || f.type === 'number' || f.type === 'pct' ? 'num' : ''}>{f.label}</th>)}{actions && <th />}</tr></thead>
            <tbody>{shown.map((r, i) => (
              <tr key={r.id ?? i} className={rowClass?.(r) ?? ''} onClick={onOpen ? () => onOpen(r) : undefined} style={onOpen ? { cursor: 'pointer' } : undefined}>
                {cols.map((f) => <td key={f.key} className={f.type === 'money' || f.type === 'number' || f.type === 'pct' ? 'num' : ''}>{cell(f, r)}</td>)}
                {actions && <td className="right nowrap" onClick={(e) => e.stopPropagation()}>{actions(r)}</td>}
              </tr>))}</tbody>
            {footer && <tfoot>{footer}</tfoot>}
          </table>
        </div>
      )}
    </>
  );
}

/** Edit one record: the form is built from the same fields as the table. */
export function Editor({ title, fields, row, onSave, onDelete, onClose, readOnly, extra, wide }: {
  title: string; fields: Field[]; row: Row; onSave: (r: Row) => Promise<string | null>; onDelete?: () => Promise<string | null>;
  onClose: () => void; readOnly?: boolean; extra?: ReactNode; wide?: boolean;
}) {
  const [v, setV] = useState<Row>({ ...row });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV((o) => ({ ...o, [k]: x }));
  async function save() {
    const miss = fields.filter((f) => f.required && f.form !== false && (v[f.key] == null || String(v[f.key]).trim() === '')).map((f) => f.label);
    if (miss.length) { setErr(`Fill in: ${miss.join(', ')}`); return; }
    const out: Row = { ...v };
    for (const f of fields) {
      if (f.type === 'money' || f.type === 'number' || f.type === 'pct') { const s = String(out[f.key] ?? '').replace(/[$,%\s]/g, ''); out[f.key] = s === '' ? null : Number(s); }
      if ((f.type === 'date' || f.type === 'select') && out[f.key] === '') out[f.key] = null;
    }
    setBusy(true); const e = await onSave(out); setBusy(false);
    if (e) setErr(e);
  }
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <div className="reg-form">
        {fields.filter((f) => f.form !== false).map((f) => (
          <label key={f.key} className={f.type === 'textarea' ? 'reg-full' : ''}>
            <span>{f.label}{f.required && ' *'}</span>
            {f.type === 'textarea' ? <textarea rows={3} value={String(v[f.key] ?? '')} disabled={readOnly} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
              : f.type === 'select' ? <select value={String(v[f.key] ?? '')} disabled={readOnly} onChange={(e) => set(f.key, e.target.value)}>
                  {!f.required && <option value="">—</option>}
                  {(f.options ?? []).map((o) => <option key={optVal(o)} value={optVal(o)}>{typeof o === 'string' ? o : o.label}</option>)}</select>
              : f.type === 'check' ? <input type="checkbox" checked={!!v[f.key]} disabled={readOnly} onChange={(e) => set(f.key, e.target.checked)} />
              : <input type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'money' || f.type === 'number' || f.type === 'pct' ? 'decimal' : undefined}
                  value={String(v[f.key] ?? '')} disabled={readOnly} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />}
            {f.help && <small className="muted">{f.help}</small>}
          </label>
        ))}
      </div>
      {extra}
      {err && <p className="error">{err}</p>}
      <div className="row between" style={{ marginTop: 12 }}>
        <div>{onDelete && !readOnly && <button className="btn danger" disabled={busy} onClick={async () => { if (!confirm('Delete this record?')) return; setBusy(true); const e = await onDelete(); setBusy(false); if (e) setErr(e); }}>Delete</button>}</div>
        <div className="row">{!readOnly && <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}<button className="btn" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button></div>
      </div>
    </Modal>
  );
}
