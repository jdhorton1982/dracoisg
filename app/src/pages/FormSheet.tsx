// The form as a sheet of paper you type on: the same layout the PDF prints (title and
// document-control block, capital labels over write-on lines, boxed sections, ruled grids,
// tick boxes, a signature strip), with every line an input. It edits the same record the
// field list does, so switching views loses nothing.
import type { ReactNode } from 'react';
import type { FormField } from '../lib/formLibrary';
import { fixedRows, ticked, type FormRecord } from '../lib/forms';

type Sig = FormRecord['signatures'][number];
const CHOICE = new Set(['passfail', 'yesno', 'picklist', 'multi']);
const optionsOf = (f: FormField): { v: string; label: string }[] =>
  f.type === 'passfail' ? [{ v: 'pass', label: 'Pass' }, { v: 'fail', label: 'Fail' }, { v: 'na', label: 'N/A' }]
  : f.type === 'yesno' ? [{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }]
  : (f.options ?? []).map((o) => ({ v: o, label: o }));
const labelOf = (f: FormField) => {
  const lim = f.type === 'number' && (f.min != null || f.max != null) ? ` · limit ${f.min ?? ''}${f.min != null && f.max != null ? ' to ' : f.max != null ? 'max ' : ' min'}${f.max ?? ''}` : '';
  return `${f.label}${f.unit ? ` (${f.unit})` : ''}${lim}`;
};
const BLOCK = ['section', 'table', 'people', 'textarea', 'checkbox', 'photo', 'signature', 'hold_point'];
const simple = (g?: FormField) => !!g && !BLOCK.includes(g.type);
// checklist answers (pass / fail, yes / no, or a short tick list) run two to a row
const yn = (g?: FormField) => !!g && (g.type === 'passfail' || g.type === 'yesno' || (g.type === 'picklist' && (g.options ?? []).length <= 4 && (g.options ?? []).join('').length <= 20)) && g.width !== 'half';

export function FormSheet({ rec, data, set, disabled, orgName, projectLabel, subtitle, sigOf, canSign, onSign, photos }: {
  rec: FormRecord; data: Record<string, unknown>; set: (id: string, v: unknown) => void; disabled: boolean; orgName: string; projectLabel: string | null; subtitle?: string;
  sigOf: (id: string) => Sig | undefined; canSign: (f: FormField) => boolean; onSign: (f: FormField) => void;
  /** Photo fields are not part of the sheet; the page renders them underneath. */
  photos?: ReactNode;
}) {
  const fields = rec.schema.fields;
  const body = fields.filter((f) => f.type !== 'signature' && f.type !== 'hold_point' && f.type !== 'photo');
  const sigs = fields.filter((f) => f.type === 'signature' || f.type === 'hold_point');
  const req = (f: FormField) => (f.required ? <i className="sh-req" title="Required"> *</i> : null);

  const cell = (f: FormField) => {
    const v = data[f.id];
    const opts = optionsOf(f);
    if (CHOICE.has(f.type) && opts.length > 0 && (f.type === 'multi' || opts.length <= 8)) return (
      <div className="sh-cell" key={f.id} role="group" aria-label={f.label}>
        <span className="sh-lab">{labelOf(f)}{req(f)}</span>
        <div className="sh-ticks">{opts.map((o) => { const on = ticked(v, o.v); const many = f.type === 'multi'; const list = Array.isArray(v) ? (v as string[]) : v ? [String(v)] : [];
          return <button type="button" key={o.v} className={`sh-tick ${on ? 'on' : ''} ${f.type === 'passfail' ? `sh-tick--${o.v}` : ''}`} aria-pressed={on} disabled={disabled}
            onClick={() => set(f.id, many ? (on ? list.filter((x) => x !== o.v) : [...list, o.v]) : on ? '' : o.v)}><span className="sh-box" aria-hidden="true">{on ? '✕' : ''}</span>{o.label}</button>; })}</div>
      </div>);
    const n = v === '' || v == null ? NaN : Number(v);
    const bad = f.type === 'number' && !isNaN(n) && ((f.min != null && n < f.min) || (f.max != null && n > f.max));
    return (
      <label className="sh-cell" key={f.id}>
        <span className="sh-lab">{labelOf(f)}{req(f)}</span>
        {f.type === 'picklist'
          ? <select className="sh-in" value={String(v ?? '')} disabled={disabled} onChange={(e) => set(f.id, e.target.value)}><option value="" />{opts.map((o) => <option key={o.v}>{o.label}</option>)}</select>
          : <input className={`sh-in ${bad ? 'sh-bad' : ''}`} type={f.type === 'date' || f.type === 'time' ? f.type : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined}
              value={String(v ?? '')} disabled={disabled} onChange={(e) => set(f.id, e.target.value)} />}
      </label>);
  };
  const grid = (f: FormField) => {
    const people = f.type === 'people';
    const cols = people ? ['Name', 'Company / craft'] : (f.columns ?? ['Item']);
    const fixed = !people && !!f.rows?.length;
    const rows = fixed ? fixedRows(f, data[f.id]) : (data[f.id] as string[][] | undefined) ?? [];
    const shown = fixed ? rows.length : Math.max(rows.length + (disabled ? 0 : 1), disabled ? 1 : Math.min(f.minRows ?? 4, 8));
    const upd = (i: number, j: number, val: string) => {
      const r = Array.from({ length: Math.max(rows.length, i + 1) }, (_, k) => cols.map((_, c) => rows[k]?.[c] ?? ''));
      r[i]![j] = val; if (!fixed) while (r.length && r[r.length - 1]!.every((c) => !c)) r.pop();   // blank rows at the end are just paper
      set(f.id, r);
    };
    return (
      <div className="sh-grid" key={f.id}>
        {f.label.trim().toLowerCase() !== (cols[0] ?? '').trim().toLowerCase() && <span className="sh-lab">{f.label}{req(f)}</span>}
        <div className="sh-scroll"><table>
          <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}{people && <th>Signature</th>}</tr></thead>
          <tbody>{Array.from({ length: shown }, (_, i) => (
            <tr key={i}>{cols.map((c, j) => <td key={j}><input aria-label={`${f.label}, row ${i + 1}, ${c}`} value={rows[i]?.[j] ?? ''} disabled={disabled} readOnly={fixed && j === 0} onChange={(e) => upd(i, j, e.target.value)} /></td>)}
              {people && <td className="sh-wet" />}</tr>))}</tbody>
        </table></div>
      </div>);
  };

  // The same grouping the printed form uses, so the screen and the paper read alike.
  const lay = (body: FormField[]): ReactNode[] => {
  const out: ReactNode[] = []; let box: { label: string; items: ReactNode[] } | null = null; let pending: string | null = null;
  const push = (n: ReactNode) => { if (box) box.items.push(n); else out.push(n); };
  const close = () => { if (box) { out.push(<section className="sh-sec" key={`s-${body[0]?.id}-${out.length}`}><h3>{box.label}</h3><div className="sh-secbody">{box.items}</div></section>); box = null; } };
  for (let i = 0; i < body.length; i++) {
    const f = body[i]!;
    if (f.type === 'section') { close(); pending = f.label; continue; }
    if (pending && f.type !== 'textarea') box = { label: pending, items: [] };
    pending = null;
    if (f.type === 'textarea') {
      close();
      out.push(<section className="sh-sec" key={f.id}><h3>{f.label}{req(f)}</h3>
        <textarea className="sh-area" aria-label={f.label} rows={Math.max(4, String(data[f.id] ?? '').split('\n').length + 1)} value={String(data[f.id] ?? '')} disabled={disabled} onChange={(e) => set(f.id, e.target.value)} /></section>);
      continue;
    }
    if (f.type === 'table' || f.type === 'people') { push(grid(f)); continue; }
    if (f.type === 'checkbox') {
      const run = [f]; while (body[i + 1]?.type === 'checkbox') run.push(body[++i]!);
      push(<div className="sh-ticks sh-ticks--row" key={f.id}>{run.map((c) => { const on = !!data[c.id];
        return <button type="button" key={c.id} className={`sh-tick ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled} onClick={() => set(c.id, !on)}><span className="sh-box" aria-hidden="true">{on ? '✕' : ''}</span>{c.label}</button>; })}</div>);
      continue;
    }
    const next = body[i + 1];
    let run = [f];
    if (f.cols && simple(f)) {   // a form brought over from paper keeps its rows
      while (run.length < f.cols && simple(body[i + 1]) && body[i + 1]!.cols === f.cols && !body[i + 1]!.br) run.push(body[++i]!);
      push(<div className={`sh-row sh-row--${f.cols}`} key={f.id}>{run.map(cell)}</div>); continue;
    }
    if (f.width === 'half' && simple(next) && next!.width === 'half') {
      run = [f, next!]; i++;
      if (simple(body[i + 1]) && body[i + 1]!.width === 'half' && simple(body[i + 2]) && body[i + 2]!.width === 'half'
        && [...run, body[i + 1]!, body[i + 2]!].every((g) => !CHOICE.has(g.type) && labelOf(g).length <= 22)) { run.push(body[i + 1]!, body[i + 2]!); i += 2; }
    } else if (yn(f) && yn(next)) { run = [f, next!]; i++; }
    const n = f.width === 'half' && run.length === 1 ? 2 : run.length;
    push(<div className={`sh-row sh-row--${n}`} key={f.id}>{run.map(cell)}</div>);
  }
  close();
  return out;
  };
  // Two-column blocks stay side by side, as on the printed form.
  const out: ReactNode[] = [];
  for (let i = 0; i < body.length;) {
    let j = i;
    if (!body[i]!.side) { while (j < body.length && !body[j]!.side) j++; out.push(...lay(body.slice(i, j))); i = j; continue; }
    while (j < body.length && body[j]!.side) j++;
    const block = body.slice(i, j); i = j;
    out.push(<div className="sh-two" key={`two${i}`}><div>{lay(block.filter((f) => f.side === 'left'))}</div><div>{lay(block.filter((f) => f.side === 'right'))}</div></div>);
  }

  const status = rec.status === 'locked' ? 'Signed and locked' : rec.status === 'void' ? 'VOID' : rec.status === 'submitted' ? 'Waiting for sign-off' : 'Draft';
  return (
    <div className="sh-desk">
      <article className="sh-paper" aria-label={`${rec.template_name} ${rec.number}`}>
        <header className="sh-head">
          <div><h2>{rec.template_name}</h2>{subtitle && <p>{subtitle}</p>}</div>
          <div className="sh-org"><b>{orgName || 'Draco'}</b><span>Document Control</span></div>
        </header>
        <div className="sh-id">
          <div><span className="sh-lab">Project</span><b>{projectLabel ?? 'Company-wide'}</b></div>
          <div><span className="sh-lab">Form no.</span><b>{rec.number}</b></div>
          <div><span className="sh-lab">Date</span><b>{rec.record_date}</b></div>
          <div><span className="sh-lab">Status</span><b>{status}</b></div>
        </div>
        {out}
        {sigs.length > 0 && <div className="sh-sigs">{sigs.map((f) => { const s = sigOf(f.id);
          return (
            <div className="sh-sig" key={f.id}>
              <div className="sh-sigline">{s ? <span className="sh-signed">{s.name}</span>
                : canSign(f) ? <button type="button" className="sh-signbtn" onClick={() => onSign(f)}>{f.type === 'hold_point' ? 'Release' : 'Sign'}</button> : null}</div>
              <span className="sh-lab">{f.label}{f.type === 'hold_point' ? ' (hold point)' : ''} / date{f.required !== false && !s ? <i className="sh-req"> *</i> : null}</span>
              <span className="sh-signote">{s ? `Signed electronically ${new Date(s.at).toLocaleString()}${s.aal === 'aal2' ? ' · MFA verified' : ''}`
                : f.type === 'hold_point' ? 'Released by someone other than the person who filled the form' : f.witness ? 'Client or third party may sign' : ''}</span>
              {s && canSign(f) && <button type="button" className="sh-resign" onClick={() => onSign(f)}>Sign again</button>}
            </div>); })}</div>}
        <footer className="sh-foot"><span>{rec.schema.prefix || rec.number.split('-')[0]} | Form v{rec.template_version}</span><span>{rec.number}</span></footer>
      </article>
      {photos}
    </div>
  );
}
