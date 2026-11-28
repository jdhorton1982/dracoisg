import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { useOrg } from '../lib/org';
import type { Project } from '../lib/pm';
import { QC_MODULES, type QcConfig } from '../lib/qc';
import {
  BOOK_STATUSES, DOC_TYPE_LABEL, compileAndSave, defaultSections, gather, newSectionId,
  type Book, type Gathered, type Section, type SectionKind,
} from '../lib/turnover';
import { Kpi, Modal, ProjectHeader, Status, canManage, canWrite } from '../components/PmParts';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fdt = (s: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const STATUS_LABELS: Record<string, string> = { approved: 'Approved', issued: 'Issued for construction', as_built: 'As-built', in_review: 'In review', draft: 'Draft' };

/** The project's turnover books. */
export function TurnoverList({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const [qs] = useSearchParams();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [adding, setAdding] = useState(!!qs.get('m'));
  const load = useCallback(async () => {
    const { data } = await supabase.from('turnover_books').select('*').eq('project_id', p.id).order('created_at');
    setBooks((data as Book[]) ?? []);
  }, [p.id]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Turnover books">
        {canWrite(myRole) && <button className="btn primary" onClick={() => setAdding(true)}>New turnover book</button>}
      </ProjectHeader>
      <p className="muted" style={{ maxWidth: 760 }}>
        A turnover book is compiled from this project's own records: signed forms, QC records and their attachments, drawings, procedures,
        certificates and lab reports. Pick the sections and their order, check what is still open, then compile one PDF with a cover, index and bookmarks.
      </p>
      {books === null ? <p className="muted">Loading…</p> : !books.length ? (
        <div className="card"><p style={{ margin: 0 }}>No turnover book on this project yet.</p></div>
      ) : (
        <div className="card">
          <table>
            <thead><tr><th>Book</th><th>Status</th><th className="hide-sm">Sections</th><th className="hide-sm">Last compiled</th><th>Pages</th><th>Open items</th><th /></tr></thead>
            <tbody>{books.map((b) => (
              <tr key={b.id}>
                <td><Link to={b.id}><strong>{b.name}</strong></Link>{b.module_key && <div className="small muted">{QC_MODULES[b.module_key]?.name ?? b.module_key}</div>}</td>
                <td><Status s={b.status} /></td>
                <td className="hide-sm">{b.sections.filter((s) => s.include !== false).length}</td>
                <td className="hide-sm small">{fdt(b.compiled_at)}</td>
                <td>{b.page_count ?? '—'}</td>
                <td>{b.open_items == null ? '—' : b.open_items ? <b className="warn-text">{b.open_items}</b> : 'None'}</td>
                <td className="right nowrap">
                  {b.document_id && <Link className="link" to={`../documents?open=${b.document_id}`}>PDF</Link>}{b.document_id && ' · '}
                  <Link className="link" to={b.id}>Open</Link>
                </td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {adding && <NewBook p={p} books={books ?? []} initialModule={qs.get('m')} onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewBook({ p, books, initialModule, onClose }: { p: Project; books: Book[]; initialModule: string | null; onClose: () => void }) {
  const nav = useNavigate();
  const { modules } = useOrg();
  const qcMods = modules.filter((m) => QC_MODULES[m.module_key]);
  const [mod, setMod] = useState(initialModule && QC_MODULES[initialModule] ? initialModule : qcMods[0]?.module_key ?? '');
  const [from, setFrom] = useState<string>('standard');
  const [name, setName] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const modName = mod ? QC_MODULES[mod]?.name ?? mod : 'Project';
  async function create() {
    setBusy(true); setErr('');
    try {
      let sections: Section[];
      if (from === 'standard') sections = defaultSections(mod || null, mod ? await QC_MODULES[mod]!.load() : null);
      else sections = (books.find((b) => b.id === from)?.sections ?? []).map((s) => ({ ...s, id: newSectionId() }));
      const { data, error } = await supabase.from('turnover_books').insert({ org_id: p.org_id, project_id: p.id, module_key: mod || null,
        name: name.trim() || `${modName} Turnover Book`, sections, options: { openItems: true, dividers: true } }).select().single();
      if (error) throw error;
      nav((data as Book).id);
    } catch (e) { setErr(errorText(e)); setBusy(false); }
  }
  return (
    <Modal title="New turnover book" onClose={onClose}>
      <div className="pm-form">
        <label className="w12">Module<select value={mod} onChange={(e) => setMod(e.target.value)}>
          {qcMods.map((m) => <option key={m.module_key} value={m.module_key}>{m.name}</option>)}
          <option value="">General (drawings, documents and forms only)</option></select></label>
        <label className="w12">Name<input value={name} placeholder={`${modName} Turnover Book`} maxLength={160} onChange={(e) => setName(e.target.value)} /></label>
        <label className="w12">Start from<select value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="standard">The standard layout for this module</option>
          {books.map((b) => <option key={b.id} value={b.id}>A copy of “{b.name}”</option>)}</select></label>
        <p className="small muted w12">You can add, remove, rename and reorder sections afterwards.</p>
        {err && <p className="error w12">{err}</p>}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create book'}</button>
      </div>
    </Modal>
  );
}

/** One book: its sections (what goes in, in what order), what is still open, and compile. */
export function TurnoverBookPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const { bid = '' } = useParams();
  const nav = useNavigate();
  const { modules } = useOrg();
  const [book, setBook] = useState<Book | null | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [cfgs, setCfgs] = useState<Record<string, QcConfig>>({});
  const [g, setG] = useState<Gathered | null>(null);
  const [step, setStep] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const edit = canWrite(myRole);
  const qcMods = modules.filter((m) => QC_MODULES[m.module_key]);

  const load = useCallback(async () => {
    const { data } = await supabase.from('turnover_books').select('*').eq('id', bid).maybeSingle();
    setBook((data as Book) ?? null); setDirty(false);
    if (data && !sel) setSel((data as Book).sections[0]?.id ?? null);
  }, [bid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  // QC configs for every module a section uses (tab lists).
  useEffect(() => {
    if (!book) return;
    const need = [...new Set(book.sections.filter((s) => s.kind === 'qc' && s.module && !cfgs[s.module]).map((s) => s.module!))];
    need.forEach((m) => QC_MODULES[m]?.load().then((c) => setCfgs((x) => ({ ...x, [m]: c }))));
  }, [book, cfgs]);
  const check = useCallback(async (b: Book) => { setG(null); try { setG(await gather(b)); } catch (e) { setErr(errorText(e)); } }, []);
  useEffect(() => { if (book) check(book); }, [book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (book === undefined) return <div className="pm muted">Loading…</div>;
  if (book === null) return <div className="pm"><p className="error">This turnover book isn't available.</p><Link to="..">Back</Link></div>;
  const b = book;
  const set = (patch: Partial<Book>) => { setBook({ ...b, ...patch }); setDirty(true); setMsg(''); };
  const setSections = (sections: Section[]) => set({ sections });
  const s = b.sections.find((x) => x.id === sel) ?? null;
  const upd = (patch: Partial<Section>) => setSections(b.sections.map((x) => (x.id === sel ? { ...x, ...patch } : x)));
  const move = (dir: -1 | 1) => {
    const i = b.sections.findIndex((x) => x.id === sel), j = i + dir;
    if (i < 0 || j < 0 || j >= b.sections.length) return;
    const xs = [...b.sections]; [xs[i], xs[j]] = [xs[j]!, xs[i]!]; setSections(xs);
  };
  const add = (kind: SectionKind) => {
    const x: Section = kind === 'qc' ? { id: newSectionId(), title: 'QC records', kind, module: b.module_key ?? qcMods[0]?.module_key, tabs: [], attachments: true }
      : kind === 'forms' ? { id: newSectionId(), title: 'Signed forms', kind, modules: b.module_key ? [b.module_key] : [] }
      : { id: newSectionId(), title: 'Documents', kind, docTypes: ['certificate'], statuses: BOOK_STATUSES };
    setSections([...b.sections, x]); setSel(x.id);
  };
  const countOf = (id: string) => g?.sections.find((x) => x.s.id === id);
  const openOf = (title: string) => g?.open.filter((o) => o.section === title).length ?? 0;

  async function save() {
    setErr('');
    const { data, error } = await supabase.from('turnover_books').update({ name: b.name, subtitle: b.subtitle, sections: b.sections, options: b.options })
      .eq('id', b.id).select().single();
    if (error) { setErr(errorText(error)); return null; }
    setBook(data as Book); setDirty(false); setMsg('Saved.'); check(data as Book);
    return data as Book;
  }
  async function compile() {
    setErr(''); setMsg('');
    const saved = dirty ? await save() : b; if (!saved) return;
    try {
      const r = await compileAndSave(saved, { number: p.number, name: p.name, client: p.client }, setStep);
      setBook(r.book); setStep('');
      const url = URL.createObjectURL(r.file); const a = document.createElement('a'); a.href = url; a.download = r.fileName; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMsg(r.saveError ? `Compiled ${r.pages} pages and downloaded, but it could not be saved to Documents: ${r.saveError}`
        : `Compiled ${r.pages} pages${r.open.length ? ` with ${r.open.length} open item${r.open.length === 1 ? '' : 's'}` : ''}. Saved to Documents and downloaded.`);
    } catch (e) { setStep(''); setErr(errorText(e)); }
  }
  async function issue() {
    if (!b.document_id) return;
    if (g?.open.length && !window.confirm(`This book has ${g.open.length} open item(s). Mark it issued anyway?`)) return;
    const { error: e1 } = await supabase.rpc('set_document_status', { p_document: b.document_id, p_status: 'issued' });
    if (e1) { setErr(errorText(e1)); return; }
    const { data, error } = await supabase.from('turnover_books').update({ status: 'Issued' }).eq('id', b.id).select().single();
    if (error) setErr(errorText(error)); else { setBook(data as Book); setMsg('Marked issued.'); }
  }
  async function remove() {
    if (!window.confirm(`Delete the turnover book “${b.name}”? The compiled PDF stays in Documents.`)) return;
    const { error } = await supabase.from('turnover_books').delete().eq('id', b.id);
    if (error) setErr(errorText(error)); else nav('..');
  }

  const included = b.sections.filter((x) => x.include !== false);
  return (
    <div className="pm tob">
      <ProjectHeader p={p} title="Turnover books">
        <Status s={b.status} />
        {b.document_id && <Link className="btn" to={`../../documents?open=${b.document_id}`}>Open PDF</Link>}
        {edit && b.status === 'Compiled' && <button className="btn" onClick={issue}>Mark issued</button>}
        {edit && <button className="btn primary" disabled={!!step} onClick={compile}>{step ? 'Compiling…' : b.compiled_at ? 'Recompile' : 'Compile book'}</button>}
      </ProjectHeader>
      <div className="row" style={{ alignItems: 'flex-end', gap: 16 }}>
        <label style={{ flex: '2 1 320px' }}>Book name<input value={b.name} disabled={!edit} maxLength={160} onChange={(e) => set({ name: e.target.value })} /></label>
        <label style={{ flex: '2 1 320px' }}>Subtitle on the cover<input value={b.subtitle ?? ''} disabled={!edit} maxLength={200} placeholder="e.g. Mechanical completion package, Unit 200"
          onChange={(e) => set({ subtitle: e.target.value || null })} /></label>
      </div>
      {(step || msg || err) && <p className={err ? 'error' : step ? 'muted' : 'info'}>{err || step || msg}</p>}
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Sections" value={String(included.length)} sub={`${b.sections.length - included.length} left out`} />
        <Kpi label="Records, forms and documents" value={g ? String(g.sections.reduce((n, x) => n + x.count, 0)) : '…'} sub={g ? `${g.sections.reduce((n, x) => n + x.files, 0)} files to include` : 'Checking…'} />
        <Kpi label="Open items" value={g ? String(g.open.length) : '…'} sub={g ? (g.open.length ? 'Listed in the book until closed' : 'Ready to turn over') : 'Checking…'} />
        <Kpi label="Last compiled" value={b.compiled_at ? new Date(b.compiled_at).toLocaleDateString() : '—'} sub={b.page_count ? `${b.page_count} pages` : 'Not compiled yet'} />
      </div>

      <div className="tob-grid">
        <section className="card tob-list">
          <div className="row between"><h2 style={{ margin: 0 }}>Sections</h2><span className="small muted">In book order</span></div>
          <div className="dr-block tob-fixed"><b>Cover & contents</b><span>Always first · clickable index and bookmarks</span></div>
          {b.sections.map((x, i) => {
            const c = countOf(x.id), o = openOf(x.title);
            return (
              <div key={x.id} className={`dr-block ${x.include === false ? 'tob-off' : ''}`} aria-selected={x.id === sel} role="button" tabIndex={0}
                onClick={() => setSel(x.id)} onKeyDown={(e) => { if (e.key === 'Enter') setSel(x.id); }}>
                <b>{i + 1}. {x.title}</b>
                <span>{x.include === false ? 'Left out' : c ? plural(c.count, x.kind === 'qc' ? 'record' : x.kind === 'forms' ? 'signed form' : 'document') : '…'}
                  {o ? ` · ${o} open` : ''}</span>
              </div>);
          })}
          {b.options?.openItems !== false && <div className="dr-block tob-fixed"><b>Open items</b><span>Always last · what to close before turnover</span></div>}
          {edit && <div className="row" style={{ marginTop: 6 }}>
            <button className="btn sm" onClick={() => add('qc')}>+ QC records</button>
            <button className="btn sm" onClick={() => add('forms')}>+ Signed forms</button>
            <button className="btn sm" onClick={() => add('documents')}>+ Documents</button>
          </div>}
          <label className="check" style={{ marginTop: 8 }}><input type="checkbox" disabled={!edit} checked={b.options?.dividers !== false}
            onChange={(e) => set({ options: { ...b.options, dividers: e.target.checked } })} /> Divider page before each section</label>
          <label className="check"><input type="checkbox" disabled={!edit} checked={b.options?.openItems !== false}
            onChange={(e) => set({ options: { ...b.options, openItems: e.target.checked } })} /> Open items page</label>
          {edit && <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" disabled={!dirty} onClick={save}>Save</button>
            {canManage(myRole) && <button className="link danger" onClick={remove}>Delete book</button>}
          </div>}
        </section>

        <section className="card">
          {!s ? <p className="muted">Select a section to change it.</p> : (
            <div className="stack">
              <div className="row between">
                <h2 style={{ margin: 0 }}>{s.kind === 'qc' ? 'QC records' : s.kind === 'forms' ? 'Signed forms' : 'Documents'}</h2>
                {edit && <div className="row">
                  <button className="btn sm" onClick={() => move(-1)}>Move up</button><button className="btn sm" onClick={() => move(1)}>Move down</button>
                  <button className="link danger" onClick={() => { setSections(b.sections.filter((x) => x.id !== s.id)); setSel(null); }}>Remove</button></div>}
              </div>
              <label>Section title<input value={s.title} disabled={!edit} maxLength={120} onChange={(e) => upd({ title: e.target.value })} /></label>
              <label className="check"><input type="checkbox" disabled={!edit} checked={s.include !== false} onChange={(e) => upd({ include: e.target.checked ? undefined : false })} /> Include in the book</label>
              {s.kind === 'qc' && <QcSettings s={s} upd={upd} edit={edit} cfg={s.module ? cfgs[s.module] : undefined} qcMods={qcMods} />}
              {s.kind === 'forms' && (
                <><p className="small muted" style={{ margin: 0 }}>Every signed, locked form filled under these modules, in form and number order. Forms not yet signed show as open items.</p>
                  <ChipPicks options={[{ k: 'safety', l: 'Safety' }, ...qcMods.map((m) => ({ k: m.module_key, l: m.name }))]} value={s.modules ?? []} edit={edit}
                    onChange={(v) => upd({ modules: v })} emptyNote="No module picked: every signed form on the project." /></>
              )}
              {s.kind === 'documents' && (
                <><p className="small muted" style={{ margin: 0 }}>The current revision of each matching document on the project. Documents of these types in another status show as open items.</p>
                  <h4 className="tob-h4">Document types</h4>
                  <ChipPicks options={Object.entries(DOC_TYPE_LABEL).map(([k, l]) => ({ k, l }))} value={s.docTypes ?? []} edit={edit} onChange={(v) => upd({ docTypes: v })} emptyNote="Every type." />
                  <h4 className="tob-h4">Statuses to include</h4>
                  <ChipPicks options={Object.entries(STATUS_LABELS).map(([k, l]) => ({ k, l }))} value={s.statuses ?? BOOK_STATUSES} edit={edit} onChange={(v) => upd({ statuses: v })} />
                  <h4 className="tob-h4">Only documents filed under</h4>
                  <ChipPicks options={modules.map((m) => ({ k: m.module_key, l: m.name }))} value={s.docModules ?? []} edit={edit} onChange={(v) => upd({ docModules: v })} emptyNote="Any module." /></>
              )}
              {g && (() => {
                const c = g.sections.find((x) => x.s.id === s.id); const items = g.open.filter((o) => o.section === s.title);
                return (
                  <div className="tob-check">
                    <h4 className="tob-h4">In this section now {dirty && <span className="muted small">(save to refresh)</span>}</h4>
                    {c?.qc && <ul className="small">{c.qc.map((x) => <li key={x.tab}>{x.t.label}: {x.rows.length} record{x.rows.length === 1 ? '' : 's'}</li>)}</ul>}
                    {c?.forms && <ul className="small">{c.forms.slice(0, 12).map((x) => <li key={x.id}>{x.template_name} {x.number}</li>)}{c.forms.length > 12 && <li>…and {c.forms.length - 12} more</li>}</ul>}
                    {c?.docs && <ul className="small">{c.docs.slice(0, 12).map((x) => <li key={x.id}>{x.doc_number ? `${x.doc_number} ` : ''}{x.title} · Rev {x.rev?.revision}</li>)}{c.docs.length > 12 && <li>…and {c.docs.length - 12} more</li>}</ul>}
                    {!!items.length && <><h4 className="tob-h4 warn-text">Open</h4><ul className="small">{items.slice(0, 15).map((o, i) => <li key={i}><b>{o.item}</b> · {o.why}</li>)}
                      {items.length > 15 && <li>…and {items.length - 15} more</li>}</ul></>}
                  </div>);
              })()}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function QcSettings({ s, upd, edit, cfg, qcMods }: { s: Section; upd: (p: Partial<Section>) => void; edit: boolean; cfg?: QcConfig;
  qcMods: { module_key: string; name: string }[] }) {
  const groups = useMemo(() => {
    if (!cfg) return [];
    const nested = cfg.NESTED_TABS ?? {};
    return cfg.TAB_GROUPS.map((g) => ({ label: g.label, tabs: g.tabs.flatMap((k) => [k, ...(nested[k] ?? [])]).filter((k) => cfg.MODULE_CONFIG[k] && !['contracts', 'subcontracts'].includes(k)) }))
      .filter((g) => g.tabs.length);
  }, [cfg]);
  const tabs = s.tabs ?? [];
  const order = groups.flatMap((g) => g.tabs);
  // Tabs stay in the module's own order whatever order they are ticked in.
  const toggle = (k: string) => upd({ tabs: tabs.includes(k) ? tabs.filter((x) => x !== k) : order.filter((x) => x === k || tabs.includes(x)) });
  return (
    <>
      <label>Module<select value={s.module ?? ''} disabled={!edit} onChange={(e) => upd({ module: e.target.value, tabs: [] })}>
        {qcMods.map((m) => <option key={m.module_key} value={m.module_key}>{m.name}</option>)}</select></label>
      <label className="check"><input type="checkbox" disabled={!edit} checked={s.attachments !== false} onChange={(e) => upd({ attachments: e.target.checked ? undefined : false })} />
        Include files attached to the records (MTRs, reports, photos)</label>
      <h4 className="tob-h4">Record tabs</h4>
      {!cfg ? <p className="muted small">Loading tabs…</p> : (
        <div className="tob-tabs">{groups.map((g) => (
          <div key={g.label}><span className="dr-panel__label">{g.label}</span>
            {g.tabs.map((k) => <label key={k} className="check"><input type="checkbox" disabled={!edit} checked={tabs.includes(k)} onChange={() => toggle(k)} /> {cfg.MODULE_CONFIG[k]!.label}</label>)}</div>))}
        </div>
      )}
    </>
  );
}

function ChipPicks({ options, value, edit, onChange, emptyNote }: { options: { k: string; l: string }[]; value: string[]; edit: boolean;
  onChange: (v: string[]) => void; emptyNote?: string }) {
  return (
    <div className="dr-uses">
      {options.map((o) => {
        const on = value.includes(o.k);
        return <button key={o.k} type="button" disabled={!edit} aria-pressed={on} className={`dr-badge ${on ? '' : 'dr-badge--free'}`}
          style={{ border: 0, cursor: edit ? 'pointer' : 'default', opacity: on ? 1 : 0.7 }}
          onClick={() => onChange(on ? value.filter((x) => x !== o.k) : [...value, o.k])}>{on ? '✓ ' : ''}{o.l}</button>;
      })}
      {!value.length && emptyNote && <span className="small muted">{emptyNote}</span>}
    </div>
  );
}
