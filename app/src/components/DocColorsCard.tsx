// Company document colours: pick a preset or your own header and accent colours,
// with a live preview of how proposals and workbooks will look.
import { useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../lib/supabase';
import { PRESETS, contrast, palette, resolveColors, type DocColors } from '../lib/docColors';
import { applyBrand } from '../lib/brand';
import { useOrg } from '../lib/org';

export function DocColorsCard({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [saved, setSaved] = useState<DocColors>({}); const [loaded, setLoaded] = useState(false); const [v, setV] = useState<DocColors>({ preset: 'draco' });
  const { current } = useOrg();
  const [name, setName] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from('organizations').select('name, doc_colors').eq('id', orgId).single().then(({ data }) => {
      const c = (data?.doc_colors as DocColors) ?? {}; setName((data?.name as string) ?? '');
      const init = c.preset || c.header ? c : { preset: 'draco' }; setSaved(init); setV(init); setLoaded(true);
    });
  }, [orgId]);
  const custom = !v.preset;
  const { header, accent } = resolveColors(v); const pal = palette(v);
  const changed = JSON.stringify(v) !== JSON.stringify(saved);
  // Try it on the whole screen while choosing; leaving without saving puts the saved scheme back.
  useEffect(() => { if (loaded && canEdit && current?.org_id === orgId) applyBrand(v.preset ? { preset: v.preset } : { header, accent }); }, [v, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedRef = useRef(saved); savedRef.current = saved;
  useEffect(() => () => { if (current?.org_id === orgId && savedRef.current && Object.keys(savedRef.current).length) applyBrand(savedRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const adjusted = custom && ((v.header && v.header.toLowerCase() !== header) || (v.accent && v.accent.toLowerCase() !== accent));

  async function save() {
    setBusy(true); setErr(''); setMsg('');
    const body: DocColors = v.preset ? { preset: v.preset } : { header, accent };
    const { error } = await supabase.rpc('set_org_doc_colors', { p_org: orgId, p_colors: body });
    setBusy(false);
    if (error) setErr(errorText(error));
    else { setSaved(body); setV(body); if (current?.org_id === orgId) applyBrand(body); setMsg('Saved. Draco, and the proposals and workbooks it makes, now use these colours.'); }
  }

  return (
    <div className="card stack doc-colors">
      <div><h3 style={{ margin: 0 }}>Colour scheme</h3>
        <p className="small muted" style={{ margin: '4px 0 0' }}>Your company's colours across Draco: the side rail, buttons, highlights and page backgrounds, the Piping Drawings program,
          the lab upload page, and the PDFs and Excel files Draco makes. Everyone in the company sees it; each person still picks dark glass, light glass or classic.</p></div>
      <div className="dc-presets" role="radiogroup" aria-label="Colour scheme">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" role="radio" aria-checked={v.preset === p.key} disabled={!canEdit}
            className={`dc-swatch ${v.preset === p.key ? 'on' : ''}`} onClick={() => setV({ preset: p.key })}>
            <span className="dc-chip" style={{ background: `linear-gradient(160deg, ${p.header}, ${palette({ preset: p.key }).headerBottom})` }}><i style={{ background: p.accent }} /></span>
            <span>{p.label}</span>
          </button>))}
        <button type="button" role="radio" aria-checked={custom} disabled={!canEdit} className={`dc-swatch ${custom ? 'on' : ''}`}
          onClick={() => setV({ header, accent })}>
          <span className="dc-chip dc-chip--custom"><i style={{ background: accent }} /></span><span>Your colours</span>
        </button>
      </div>
      {custom && <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
        <label className="dc-pick">Header colour<input type="color" value={v.header ?? header} disabled={!canEdit} onChange={(e) => setV({ ...v, header: e.target.value })} /><code>{(v.header ?? header).toUpperCase()}</code></label>
        <label className="dc-pick">Accent colour<input type="color" value={v.accent ?? accent} disabled={!canEdit} onChange={(e) => setV({ ...v, accent: e.target.value })} /><code>{(v.accent ?? accent).toUpperCase()}</code></label>
        {adjusted && <p className="small muted" style={{ flexBasis: '100%', margin: 0 }}>Darkened a little so text stays readable on paper (header {header.toUpperCase()}, accent {accent.toUpperCase()}).</p>}
      </div>}
      {/* Live preview of the document look */}
      <div className="dc-preview" aria-label="Preview">
        <div className="dc-band" style={{ background: `linear-gradient(180deg, ${pal.headerTop}, ${pal.headerBottom})` }}>
          <b>{name || 'Your company'}</b><span>Proposal<small>No. 01 · {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</small></span>
        </div>
        <div className="dc-body">
          <div className="dc-panel" style={{ background: pal.panel, borderColor: pal.panelEdge }}><em>To</em>Owner / client<em>Project</em>26-002 Hovey Station</div>
          <div className="dc-tile"><em>Total proposal price</em><strong style={{ color: pal.accent }}>$1,245,000</strong></div>
          <div className="dc-h"><i style={{ background: pal.accent }} />Price schedule</div>
          <div className="dc-row dc-row--head" style={{ background: pal.headRow }}><span>Item</span><span>Description</span><span>Amount</span></div>
          <div className="dc-row"><span>1</span><span>Div 33 Utilities</span><span>$812,400</span></div>
          <div className="dc-row dc-row--tot" style={{ background: pal.totalRow, borderColor: pal.panelEdge }}><span /><span>Total</span><span style={{ color: pal.accent }}>$1,245,000</span></div>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Header text contrast {contrast(header, '#ffffff').toFixed(1)}:1 · accent on paper {contrast(accent, '#ffffff').toFixed(1)}:1</p>
      {err && <p className="error">{err}</p>}{msg && <p className="info">{msg}</p>}
      {canEdit ? <div className="row"><button className="btn primary" onClick={save} disabled={!changed || busy}>{busy ? 'Saving…' : 'Save colours'}</button>
        {changed && <button className="btn" onClick={() => setV(saved)}>Undo</button>}</div>
        : <p className="small muted">Company owners and admins change these.</p>}
    </div>
  );
}
