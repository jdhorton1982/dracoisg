import { useCallback, useEffect, useMemo, useState } from 'react';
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
  const fields = t.schema.fields;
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
      </div>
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
            <div key={f.id} className={`dr-block ${f.type === 'section' ? 'dr-block--section' : ''}`}
              aria-selected={f.id === selected} role="button" tabIndex={0}
              onClick={() => setSelected(f.id)} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(f.id); }}>
              <b>{f.label}</b><span>{hintOf(f.type)}{f.required ? ' · required' : ''}</span>
            </div>
          ))}
          <div className="dr-drop">{fields.length ? 'Pick a field on the left to add it here' : 'Start by picking a field on the left'}</div>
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
    </div>
  );
}
