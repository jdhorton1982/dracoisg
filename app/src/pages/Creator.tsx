import { useCallback, useEffect, useMemo, useState } from 'react';
import { DocColorsCard } from '../components/DocColorsCard';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { appIcon } from '../lib/apps';

/** Creator — the shared builder for forms, checklists and report templates
 *  (design system: CreatorTab). Saved in Draco Core so any app can use them. */

type Kind = 'form' | 'checklist' | 'report';
type FieldType = 'section' | 'text' | 'number' | 'date' | 'passfail' | 'picklist'
  | 'weld_number' | 'heat_number' | 'photo' | 'signature' | 'hold_point';

interface Field { id: string; type: FieldType; label: string; required?: boolean; on_pdf?: boolean; options?: string[] }
interface Template {
  id: string; kind: Kind; name: string; description: string | null; module_keys: string[];
  schema: { fields: Field[] }; status: string; current_version: number; has_unpublished: boolean; updated_at: string;
}
interface ModuleRow { key: string; name: string; status: string }

const PALETTE: { type: FieldType; glyph: string; label: string; hint: string }[] = [
  { type: 'section', glyph: '§', label: 'Section heading', hint: 'Section' },
  { type: 'text', glyph: 'Aa', label: 'Text', hint: 'Text' },
  { type: 'number', glyph: '12', label: 'Number', hint: 'Number' },
  { type: 'date', glyph: 'DT', label: 'Date', hint: 'Date' },
  { type: 'passfail', glyph: 'P/F', label: 'Pass / Fail / N/A', hint: 'Pass / Fail / N/A' },
  { type: 'picklist', glyph: '▾', label: 'Pick list', hint: 'Pick list' },
  { type: 'weld_number', glyph: 'WN', label: 'Weld number', hint: 'Weld no. · from weld log' },
  { type: 'heat_number', glyph: 'HT', label: 'Heat number', hint: 'Heat no. · from MTRs' },
  { type: 'photo', glyph: 'PH', label: 'Photo', hint: 'Photo' },
  { type: 'signature', glyph: 'SG', label: 'Signature', hint: 'Signature' },
  { type: 'hold_point', glyph: 'HP', label: 'Hold point', hint: 'Hold point' },
];
const hintOf = (t: FieldType) => PALETTE.find((p) => p.type === t)?.hint ?? t;
const KIND_LABEL: Record<Kind, string> = { form: 'Forms', checklist: 'Checklists', report: 'Report templates' };
const newId = () => Math.random().toString(36).slice(2, 10);

export function Creator({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const canEdit = myRole === 'owner' || myRole === 'admin' || myRole === 'manager';
  const [tab, setTab] = useState<Kind | 'library'>('form');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [editing, setEditing] = useState<Template | null>(null);

  const load = useCallback(async () => {
    const [t, m] = await Promise.all([
      supabase.from('creator_templates')
        .select('id,kind,name,description,module_keys,schema,status,current_version,has_unpublished,updated_at')
        .eq('org_id', orgId).neq('status', 'archived').order('updated_at', { ascending: false }),
      supabase.from('modules').select('key,name,status').order('sort_order'),
    ]);
    setTemplates((t.data as Template[]) ?? []);
    setModules(m.data ?? []);
  }, [orgId]);
  useEffect(() => { load(); }, [load]);

  const blank = (kind: Kind): Template => ({
    id: '', kind, name: '', description: null, module_keys: [], schema: { fields: [] },
    status: 'draft', current_version: 0, has_unpublished: true, updated_at: '',
  });

  if (editing) {
    return <Builder template={editing} modules={modules} orgId={orgId} canEdit={canEdit}
      onClose={() => { setEditing(null); load(); }} />;
  }

  const shown = tab === 'library' ? templates : templates.filter((t) => t.kind === tab);
  return (
    <div className="stack">
      <LogoCard orgId={orgId} canEdit={myRole === 'owner' || myRole === 'admin'} />
      <DocColorsCard orgId={orgId} canEdit={myRole === 'owner' || myRole === 'admin'} />
      <nav className="dr-tabs" aria-label="Creator">
        {(['form', 'checklist', 'report'] as Kind[]).map((k) => (
          <button key={k} aria-selected={tab === k} onClick={() => setTab(k)}>{KIND_LABEL[k]}</button>
        ))}
        <button aria-selected={tab === 'library'} onClick={() => setTab('library')}>Library</button>
      </nav>
      <div className="row between">
        <p className="muted small" style={{ margin: 0 }}>
          Build once, use in any app. Publishing freezes a numbered version; records keep the version they were filled on.
        </p>
        {canEdit && tab !== 'library' && (
          <button className="btn primary" onClick={() => setEditing(blank(tab))}>
            New {tab === 'report' ? 'report template' : tab}
          </button>
        )}
      </div>
      <section className="card">
        {shown.length === 0 && <p className="muted">Nothing here yet.</p>}
        {shown.length > 0 && (
          <table>
            <thead><tr><th>Name</th><th>Type</th><th>Used in</th><th>Version</th><th /></tr></thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.name}</strong></td>
                  <td>{KIND_LABEL[t.kind]}</td>
                  <td><div className="dr-uses">{t.module_keys.map((k) => {
                    const ic = appIcon(k);
                    return <span key={k} className="dr-appicon" style={{ background: ic.color }} title={k}>{ic.initials}</span>;
                  })}</div></td>
                  <td>
                    {t.current_version > 0 ? <span className="dr-badge">v{t.current_version}</span>
                      : <span className="dr-badge dr-badge--pilot">Draft</span>}
                    {t.current_version > 0 && t.has_unpublished && <span className="muted small"> · unpublished edits</span>}
                  </td>
                  <td className="right"><button className="link" onClick={() => setEditing(t)}>{canEdit ? 'Edit' : 'View'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Builder({ template, modules, orgId, canEdit, onClose }: {
  template: Template; modules: ModuleRow[]; orgId: string; canEdit: boolean; onClose: () => void;
}) {
  const [t, setT] = useState<Template>(template);
  const [selected, setSelected] = useState<string | null>(template.schema.fields[0]?.id ?? null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<'build' | 'preview' | 'history'>('build');
  const [dragId, setDragId] = useState<string | null>(null);
  const [versions, setVersions] = useState<{ version: number; published_at: string }[]>([]);
  const fields = t.schema.fields;
  useEffect(() => {
    if (!t.id || mode !== 'history') return;
    supabase.from('creator_template_versions').select('version,published_at').eq('template_id', t.id)
      .order('version', { ascending: false }).then(({ data }) => setVersions(data ?? []));
  }, [t.id, mode, t.current_version]);
  const sel = useMemo(() => fields.find((f) => f.id === selected) ?? null, [fields, selected]);

  const setFields = (fs: Field[]) => { setT({ ...t, schema: { fields: fs } }); setDirty(true); };
  const add = (type: FieldType) => {
    const f: Field = { id: newId(), type, label: PALETTE.find((p) => p.type === type)!.label,
      required: false, on_pdf: true, ...(type === 'picklist' ? { options: ['Option 1', 'Option 2'] } : {}) };
    setFields([...fields, f]);
    setSelected(f.id);
  };
  const update = (patch: Partial<Field>) => setFields(fields.map((f) => (f.id === selected ? { ...f, ...patch } : f)));
  const move = (dir: -1 | 1) => {
    const i = fields.findIndex((f) => f.id === selected);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= fields.length) return;
    const fs = [...fields];
    [fs[i], fs[j]] = [fs[j]!, fs[i]!];
    setFields(fs);
  };
  const remove = () => { setFields(fields.filter((f) => f.id !== selected)); setSelected(null); };
  const duplicate = () => {
    const i = fields.findIndex((f) => f.id === selected);
    if (i < 0) return;
    const copy = { ...fields[i]!, id: newId(), label: `${fields[i]!.label} (copy)` };
    const fs = [...fields]; fs.splice(i + 1, 0, copy); setFields(fs); setSelected(copy.id);
  };
  const dropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const fs = [...fields];
    const from = fs.findIndex((f) => f.id === dragId);
    const [moved] = fs.splice(from, 1);
    fs.splice(fs.findIndex((f) => f.id === targetId), 0, moved!);
    setFields(fs); setDragId(null);
  };
  const toggleApp = (k: string) => {
    setT({ ...t, module_keys: t.module_keys.includes(k) ? t.module_keys.filter((x) => x !== k) : [...t.module_keys, k] });
    setDirty(true);
  };

  async function save(): Promise<Template | null> {
    setMsg(null);
    if (t.name.trim().length < 2) { setMsg({ kind: 'error', text: 'Give it a name first.' }); return null; }
    const { data, error } = await supabase.rpc('save_creator_template', {
      p_org: orgId, p_id: t.id || null, p_kind: t.kind, p_name: t.name, p_description: t.description ?? '',
      p_module_keys: t.module_keys, p_schema: t.schema,
    });
    if (error) { setMsg({ kind: 'error', text: errorText(error) }); return null; }
    setT(data as Template);
    setDirty(false);
    setMsg({ kind: 'info', text: 'Saved as draft.' });
    return data as Template;
  }

  async function publish() {
    const saved = dirty || !t.id ? await save() : t;
    if (!saved) return;
    const { data, error } = await supabase.rpc('publish_creator_template', { p_id: saved.id });
    if (error) return setMsg({ kind: 'error', text: errorText(error) });
    setT(data as Template);
    setMsg({ kind: 'info', text: `Published as version ${(data as Template).current_version}.` });
  }

  const available = modules.filter((m) => m.status !== 'retired');

  return (
    <div className="stack">
      <div className="row between">
        <button className="link" onClick={() => { if (!dirty || confirm('Leave without saving?')) onClose(); }}>← Back to Creator</button>
        {msg && <span className={msg.kind === 'error' ? 'error' : 'info'}>{msg.text}</span>}
        <div className="seg" role="tablist" aria-label="Builder view">
          <button role="tab" aria-selected={mode === 'build'} onClick={() => setMode('build')}>Build</button>
          <button role="tab" aria-selected={mode === 'preview'} onClick={() => setMode('preview')}>Preview</button>
          <button role="tab" aria-selected={mode === 'history'} onClick={() => setMode('history')} disabled={!t.id}>Versions</button>
        </div>
      </div>
      {mode === 'preview' && <Preview t={t} />}
      {mode === 'history' && (
        <section className="card">
          <h2>Published versions</h2>
          {versions.length === 0 ? <p className="muted">Not published yet.</p> : (
            <table><thead><tr><th>Version</th><th>Published</th></tr></thead><tbody>
              {versions.map((v) => <tr key={v.version}><td><span className="dr-badge">v{v.version}</span></td>
                <td>{new Date(v.published_at).toLocaleString()}</td></tr>)}
            </tbody></table>
          )}
          <p className="muted small">Records filled in the field keep the version they were filled on, so an audit shows exactly what the inspector saw.</p>
        </section>
      )}
      {mode === 'build' && (
      <div className="dr-creator">
        <div className="dr-panel">
          <p className="dr-panel__label">Add a field</p>
          <div className="dr-palette">
            {PALETTE.map((p) => (
              <button key={p.type} disabled={!canEdit} onClick={() => add(p.type)}><i>{p.glyph}</i>{p.label}</button>
            ))}
          </div>
        </div>

        <div className="dr-canvas">
          <div className="dr-canvas__head">
            <input aria-label="Name" placeholder="Name, e.g. Daily weld inspection" value={t.name} disabled={!canEdit}
              onChange={(e) => { setT({ ...t, name: e.target.value }); setDirty(true); }}
              style={{ font: '600 20px var(--font-display)', border: 0, padding: 0, flex: 1 }} />
            {t.current_version > 0
              ? <span className={`dr-badge ${t.has_unpublished || dirty ? 'dr-badge--pilot' : ''}`}>
                  {t.has_unpublished || dirty ? `Draft · after v${t.current_version}` : `Published · v${t.current_version}`}
                </span>
              : <span className="dr-badge dr-badge--pilot">Draft</span>}
          </div>
          {fields.map((f) => (
            <div key={f.id} className={`dr-block ${f.type === 'section' ? 'dr-block--section' : ''} ${dragId === f.id ? 'dragging' : ''}`}
              aria-selected={f.id === selected} role="button" tabIndex={0} draggable={canEdit}
              onDragStart={() => setDragId(f.id)} onDragEnd={() => setDragId(null)}
              onDragOver={(e) => e.preventDefault()} onDrop={() => dropOn(f.id)}
              onClick={() => setSelected(f.id)} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(f.id); }}>
              <b>{f.label}</b><span>{hintOf(f.type)}{f.required ? ' · required' : ''}</span>
            </div>
          ))}
          <div className="dr-drop">{fields.length ? 'Pick a field on the left to add it · drag fields to reorder' : 'Start by picking a field on the left'}</div>
          <label className="desc">Instructions for the person filling it in
            <textarea rows={2} maxLength={1000} disabled={!canEdit} value={t.description ?? ''}
              onChange={(e) => { setT({ ...t, description: e.target.value }); setDirty(true); }}
              placeholder={t.kind === 'checklist' ? 'e.g. Walk the line before hydro; every item must be Pass or N/A.' : 'e.g. One form per weld, filled at the time of inspection.'} /></label>
        </div>

        <div className="dr-panel dr-props">
          <p className="dr-panel__label">Field settings</p>
          {sel ? (
            <>
              <div className="dr-field"><label>Label
                <input value={sel.label} disabled={!canEdit} maxLength={200} onChange={(e) => update({ label: e.target.value })} />
              </label></div>
              {sel.type === 'picklist' && (
                <div className="dr-field"><label>Choices (one per line)
                  <textarea rows={4} disabled={!canEdit} value={(sel.options ?? []).join('\n')}
                    onChange={(e) => update({ options: e.target.value.split('\n') })} />
                </label></div>
              )}
              {(sel.type === 'weld_number' || sel.type === 'heat_number') && (
                <p className="muted small" style={{ margin: 0 }}>
                  Pulls from the app's {sel.type === 'weld_number' ? 'weld log' : 'material / MTR records'} on the current project.
                </p>
              )}
              {sel.type !== 'section' && (
                <label className="check"><input type="checkbox" disabled={!canEdit} checked={!!sel.required}
                  onChange={(e) => update({ required: e.target.checked })} /> Required</label>
              )}
              <label className="check"><input type="checkbox" disabled={!canEdit || sel.type === 'signature' || sel.type === 'photo'}
                checked={sel.type === 'signature' || sel.type === 'photo' || !!sel.on_pdf}
                onChange={(e) => update({ on_pdf: e.target.checked })} /> Show on PDF report</label>
              {canEdit && (
                <div className="row">
                  <button className="btn" onClick={() => move(-1)}>Move up</button>
                  <button className="btn" onClick={() => move(1)}>Move down</button>
                  <button className="btn" onClick={duplicate}>Duplicate</button>
                  <button className="link danger" onClick={remove}>Remove</button>
                </div>
              )}
            </>
          ) : <p className="muted small" style={{ margin: 0 }}>Select a field to change it.</p>}

          <p className="dr-panel__label" style={{ marginTop: 8 }}>Use in</p>
          <div className="dr-uses">
            {available.map((m) => {
              const on = t.module_keys.includes(m.key);
              return (
                <button key={m.key} type="button" disabled={!canEdit} onClick={() => toggleApp(m.key)}
                  className={`dr-badge ${on ? '' : 'dr-badge--free'}`} aria-pressed={on}
                  style={{ border: 0, cursor: canEdit ? 'pointer' : 'default', opacity: on ? 1 : 0.7 }}>
                  {on ? '✓ ' : ''}{m.name}
                </button>
              );
            })}
          </div>
          {canEdit && (
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" onClick={save}>Save draft</button>
              <button className="btn primary" onClick={publish}>Publish {t.kind === 'report' ? 'template' : t.kind}</button>
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

/** How the form looks to the person filling it in (nothing is saved here). */
function Preview({ t }: { t: Template }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const set = (id: string, v: string) => setVals({ ...vals, [id]: v });
  return (
    <section className="card preview">
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t.name || 'Untitled'}</h2>
        <span className="dr-badge dr-badge--free">Preview — nothing is saved</span>
      </div>
      {t.description && <p className="muted" style={{ marginTop: 6 }}>{t.description}</p>}
      <div className="stack" style={{ marginTop: 12 }}>
        {t.schema.fields.map((f) => {
          const req = f.required ? <span className="req" aria-label="required"> *</span> : null;
          switch (f.type) {
            case 'section':
              return <h3 key={f.id} className="pv-section">{f.label}</h3>;
            case 'passfail':
              return (
                <fieldset key={f.id} className="pv-pf">
                  <legend>{f.label}{req}</legend>
                  {['Pass', 'Fail', 'N/A'].map((o) => (
                    <button type="button" key={o} aria-pressed={vals[f.id] === o} onClick={() => set(f.id, o)}
                      className={`pf ${vals[f.id] === o ? `on ${o === 'Fail' ? 'fail' : ''}` : ''}`}>{o}</button>
                  ))}
                </fieldset>
              );
            case 'picklist':
              return <label key={f.id}><span>{f.label}{req}</span><select value={vals[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)}>
                <option value="">Choose…</option>{(f.options ?? []).filter(Boolean).map((o) => <option key={o}>{o}</option>)}</select></label>;
            case 'date':
              return <label key={f.id}><span>{f.label}{req}</span><input type="date" value={vals[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} /></label>;
            case 'number':
              return <label key={f.id}><span>{f.label}{req}</span><input inputMode="decimal" value={vals[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} /></label>;
            case 'weld_number':
            case 'heat_number':
              return <label key={f.id}><span>{f.label}{req}</span><input className="mono-input" placeholder={f.type === 'weld_number' ? 'Search weld log… e.g. L4-W-0217' : 'Search MTRs… e.g. HT-55821'}
                value={vals[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} /></label>;
            case 'photo':
              return <div key={f.id} className="pv-box"><b>{f.label}{req}</b><span>Tap to take or attach a photo</span></div>;
            case 'signature':
              return <div key={f.id} className="pv-box sig"><b>{f.label}{req}</b><span>Sign here</span></div>;
            case 'hold_point':
              return <div key={f.id} className="pv-box hold"><b>Hold point · {f.label}</b><span>Work stops until this is signed off</span></div>;
            default:
              return <label key={f.id}><span>{f.label}{req}</span><input value={vals[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)} /></label>;
          }
        })}
        {t.schema.fields.length === 0 && <p className="muted">Add fields in Build to see them here.</p>}
      </div>
    </section>
  );
}

// Company logo: printed on every signed form and report Draco makes.
function LogoCard({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data } = await supabase.from('organizations').select('logo_path').eq('id', orgId).single();
    if (!data?.logo_path) { setUrl(null); return; }
    const d = await supabase.storage.from('branding').download(data.logo_path);
    setUrl(d.data ? URL.createObjectURL(d.data) : null);
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  async function upload(f: File) {
    setErr('');
    if (!/^image\/(png|jpeg)$/.test(f.type)) { setErr('Use a PNG or JPG.'); return; }
    if (f.size > 2 * 1024 * 1024) { setErr('Keep the logo under 2 MB.'); return; }
    setBusy(true);
    const path = `${orgId}/logo-${Date.now()}.${f.type === 'image/png' ? 'png' : 'jpg'}`;
    const up = await supabase.storage.from('branding').upload(path, f, { contentType: f.type });
    if (up.error) { setErr(errorText(up.error)); setBusy(false); return; }
    const { error } = await supabase.rpc('set_org_logo', { p_org: orgId, p_path: path });
    if (error) setErr(errorText(error)); else load();
    setBusy(false);
  }
  return (
    <div className="card row between" style={{ marginBottom: 0 }}>
      <div className="row">
        <div className="logo-box">{url ? <img src={url} alt="Company logo" /> : <span className="small muted">No logo</span>}</div>
        <div><strong>Company logo</strong><div className="small muted">Printed on every signed form and report. PNG or JPG, under 2 MB.</div>{err && <div className="error small">{err}</div>}</div>
      </div>
      {canEdit && <label className="btn">{busy ? 'Uploading…' : url ? 'Replace logo' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} /></label>}
    </div>
  );
}
