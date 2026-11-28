"""Section headings for QC tabs, taken from the app's own form sheet.

groups.py <templates-dir> <app/src/qc> out.json
For a QC tab whose fields are the boxes of a form sheet (same data-field keys), writes the
sheet's sections and field order so the tab can show them grouped instead of as one long list.
"""
import sys, json, re, glob, os
from bs4 import BeautifulSoup, Tag
SRC, QC, OUT = sys.argv[1:4]
APP = {'welding_qc': 'hotpass', 'electrical_qc': 'sparky', 'mechanical_qc': 'millwright', 'turnaround_qc': 'turnaround', 'shop_qc': 'codeshop'}
txt = lambda e: re.sub(r'\s+', ' ', e.get_text(' ', strip=True)).strip() if e is not None else ''
def sheet_groups(path):
    soup = BeautifulSoup(open(path, encoding='utf-8').read(), 'html.parser')
    groups = [['Identification', []]]
    def walk(el, title):
        for ch in el.children:
            if not isinstance(ch, Tag): continue
            c = ch.get('class') or []
            if 'grp' in c or 'block' in c:
                h = ch.select_one(':scope > .gh, :scope > .bh'); t = txt(h) or title
                if groups[-1][0] != t: groups.append([t, []])
                walk(ch, t); continue
            k = ch.get('data-field')
            if k and k not in [x for g in groups for x in g[1]]: groups[-1][1].append(k)
            walk(ch, title)
    for sh in soup.select('.sheet'): walk(sh, 'Identification')
    return [g for g in groups if g[1]]
out = {}
for mod, app in APP.items():
    cfg = json.load(open(f'{QC}/{mod}.json'))
    sheets = {os.path.basename(p)[:-5]: sheet_groups(p) for p in sorted(glob.glob(f'{SRC}/{app}/*.html'))}
    for tab, t in cfg['MODULE_CONFIG'].items():
        cols = [c['key'] for c in t['cols'] if c.get('type') != 'hidden']
        if len(cols) < 15 or any(c.get('group') for c in t['cols']): continue
        best = max(sheets.items(), key=lambda kv: len(set(cols) & {k for g in kv[1] for k in g[1]}), default=None)
        if not best: continue
        hit = set(cols) & {k for g in best[1] for k in g[1]}
        if len(hit) < 0.7 * len(cols) or len(best[1]) < 3: continue
        gs = [[title, [k for k in keys if k in hit]] for title, keys in best[1]]
        out.setdefault(mod, {})[tab] = [g for g in gs if g[1]]
        print(mod, tab, best[0], f'{len(hit)}/{len(cols)}', len(out[mod][tab]), 'sections; ungrouped:', [c for c in cols if c not in hit])
json.dump(out, open(OUT, 'w'), indent=1, ensure_ascii=False)
