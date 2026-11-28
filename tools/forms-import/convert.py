# Converts the apps' blank-form HTML sheets into Draco form definitions.
import sys, re, json, glob, os
from bs4 import BeautifulSoup, Tag
SRC = sys.argv[1]; OUT = sys.argv[2]
MOD = {'hotpass': 'welding_qc', 'sparky': 'electrical_qc', 'turnaround': 'turnaround_qc', 'codeshop': 'shop_qc', 'millwright': 'mechanical_qc', 'rowqc': 'row_progress'}
TICKS = {'yes', 'no', 'n/a', 'na', 'pass', 'fail', 'ok', 'acc', 'rej', 'accept', 'reject', 'sat', 'unsat', 'done', 'complete', 'c', 'nc', 'a', 'r', 'y', 'n', 'checked', 'verified', 'not ok', 'acceptable', 'rejected', 'accepted'}
def txt(el):
    if el is None: return ''
    s = el.get_text(' ', strip=True) if isinstance(el, Tag) else str(el)
    s = s.replace('″', '"').replace('′', "'")
    return re.sub(r'\s+', ' ', s).strip()
def cls(el): return el.get('class') or []
def slug(s): return re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')[:40] or 'f'
stats = {'tables_fixed': [], 'skipped': []}

def convert(path, app):
    soup = BeautifulSoup(open(path, encoding='utf-8').read(), 'html.parser')
    sheets = soup.select('.sheet')
    if not sheets: return None
    h1 = soup.select_one('.sheet .mast h1'); name = txt(h1)
    sub = txt(soup.select_one('.sheet .mast .sub'))
    foot = txt(soup.select_one('.sheet .foot span')); code = re.split(r'\s*\|\s*', foot)[0].strip() if foot else ''
    fields = []; used = set()
    def fid(base):
        b = slug(base); i = 2; k = b
        while k in used: k = f'{b}_{i}'; i += 1
        used.add(k); return k
    def add(f):
        if state['side'] and f['type'] != 'signature': f['side'] = state['side']
        if state['cols'] and f['type'] in ('text', 'date', 'yesno', 'picklist') and f.get('width') == 'half':
            f['cols'] = state['cols']
            if state['br']: f['br'] = True; state['br'] = False
        fields.append(f); return f
    state = {'half': False, 'lastsec': None, 'cols': 0, 'br': False, 'side': None}
    def choice(label, opts_el, key):
        opts = [txt(o) for o in opts_el.select('.opt')]; opts = [o for o in opts if o]
        if not opts: return add({'id': fid(key or label), 'type': 'checkbox', 'label': label})
        low = [o.lower() for o in opts]
        if low == ['yes', 'no']: return add({'id': fid(key or label), 'type': 'yesno', 'label': label, **({'width': 'half'} if state['half'] else {})})
        head = lambda o: re.split(r'[^a-z/]+', o.strip())[0]
        single = (len(opts) <= 4 and re.search(r'^(result|units?|status|disposition|outcome|accept(ed|ance)?)\b', label.lower()) is not None) or set(low) <= TICKS or (len(opts) <= 4 and all(head(o) in TICKS for o in low) and 'all that apply' not in label.lower())
        return add({'id': fid(key or label), 'type': 'picklist' if single else 'multi', 'label': label, 'options': opts, **({'width': 'half'} if state['half'] and len(' '.join(opts)) < 26 else {})})
    def field(el):
        lab = txt(el.find('label'))
        if re.fullmatch(r'(sheet|page)[ _]+of[ _]+', lab.lower()): return
        o = el.select_one('.opts')
        if o is not None: return choice(lab, o, o.get('data-field'))
        ln = el.select_one('.line, .ln, .lines, [data-field]')
        key = ln.get('data-field') if ln is not None else None
        if el.select_one('[data-mirror]') is not None: return   # a box repeated from the first sheet
        area = ln is not None and ('lines' in cls(ln) or 'tall' in cls(ln))
        l = lab.lower()
        t = 'textarea' if area else 'date' if re.fullmatch(r'(.* )?date( .*)?', l) and not re.search(r'time|/|&|sign|by\b|and', l) else 'text'
        f = {'id': fid(key or lab), 'type': t, 'label': lab or (key or '').replace('_', ' ').title()}
        if state['half'] and t != 'textarea': f['width'] = 'half'
        return add(f)
    def table(tb, heading):
        if 'ref-tbl' in cls(tb): return
        hrows = tb.select('thead tr'); 
        if not hrows: return
        heads = [txt(th) for th in hrows[-1].find_all(['th', 'td'])]
        if len(hrows) > 1:   # grouped header: prefix with the group name
            groups = []; 
            for th in hrows[0].find_all(['th', 'td']):
                span = int(th.get('colspan') or 1); rs = int(th.get('rowspan') or 1)
                groups += [(txt(th), rs > 1)] * span
            sub = iter(heads); heads = []
            for g, whole in groups:
                if whole: heads.append(g)
                else:
                    try: heads.append(f'{g} {next(sub)}'.strip())
                    except StopIteration: heads.append(g)
        rows = [[c for c in tr.find_all(['td', 'th'])] for tr in tb.select('tbody tr')]
        rows = [r for r in rows if len(r) == len(heads)] or rows
        n = len(heads)
        def ctext(td):
            if td.select_one('.opts') is None: return txt(td)
            return ' '.join(txt(x) for x in td.children if not (isinstance(x, Tag) and 'opts' in cls(x))).strip()
        def coltext(i): return [ctext(r[i]) if i < len(r) else '' for r in rows]
        def colopts(i):
            for r in rows:
                if i < len(r):
                    o = [txt(x) for x in r[i].select('.opt')]; o = [x for x in o if x]
                    if o: return o
            return []
        numcol = [i for i in range(n) if heads[i].strip() in ('#', 'No.', 'No', 'Item', 'Seq', 'Step', 'Pass', 'Line', 'Row') and all(re.fullmatch(r'\d{0,3}\.?', t) for t in coltext(i)) and (any(coltext(i)) or heads[i].strip() == '#')]
        filled = [i for i in range(n) if i not in numcol and rows and sum(1 for t in coltext(i) if t) >= max(1, 0.8 * len(rows))]
        free = [i for i in range(n) if i not in numcol and i not in filled]
        if len(filled) > 1 and free:
            avg = lambda i: sum(len(t) for t in coltext(i)) / max(1, len(rows))
            main = max(filled, key=avg); extra = [i for i in filled if i != main]
            if all(avg(i) <= 6 for i in extra): numcol += extra; filled = [main]
            else:
                # a category column beside the item: carry it into the row label
                cat = extra[0]; last = ''
                for r in rows:
                    c = ctext(r[cat]) or last; last = c
                    if c and ctext(r[main]): r[main].string = f'{c}: {ctext(r[main])}'
                numcol += extra; filled = [main]
        ntab = state.get('ntab', 1)
        first = next((heads[i] for i in range(n) if i not in numcol and heads[i]), '')
        label = heading or (heads[filled[0]] if filled else '') or ('Entries' if ntab == 1 else first) or 'Log'
        if rows and not free:   # a table that is all print: reference data, not something to fill in
            stats['skipped'].append(f'{path}: reference table "{label}"'); return
        if len(filled) == 1 and free:
            tickh = [heads[i] for i in free if heads[i].lower().strip() in TICKS]
            other = [heads[i] for i in free if heads[i].lower().strip() not in TICKS]
            labels = coltext(filled[0])
            optcols = [i for i in free if colopts(i)]
            if not tickh and len(optcols) == 1 and len(free) <= 3:
                tickh = colopts(optcols[0]); other = [heads[i] for i in free if i != optcols[0]]
            if tickh and len(tickh) >= 1 and len(other) <= 2:
                if state['lastsec'] != label: add({'id': fid('sec_' + label), 'type': 'section', 'label': heads[filled[0]] if not heading else heading})
                for lb in labels:
                    if not lb: continue
                    lb = lb[:200]
                    if len(tickh) == 1: add({'id': fid(lb), 'type': 'checkbox', 'label': lb})
                    elif [t.lower() for t in tickh] == ['yes', 'no']: add({'id': fid(lb), 'type': 'yesno', 'label': lb})
                    else: add({'id': fid(lb), 'type': 'picklist', 'label': lb, 'options': tickh})
                for o in other: add({'id': fid(label + ' ' + o), 'type': 'textarea', 'label': o})
                return
            # fixed row labels with cells to fill in
            cols = [heads[i] or 'Item' for i in range(n) if i not in numcol]
            stats['tables_fixed'].append(f'{path}: {label} rows={len(labels)}')
            return add({'id': fid(label), 'type': 'table', 'label': label, 'columns': [heads[filled[0]] or 'Item'] + [heads[i] for i in free], 'rows': [l for l in labels if l]})
        cols = [heads[i] for i in range(n) if i not in numcol and heads[i]]
        if not cols: return
        f = {'id': fid(label), 'type': 'table', 'label': label, 'columns': cols[:12]}
        if len(rows) >= 2: f['minRows'] = min(len(rows), 20)
        if len(filled) > 1: stats['tables_fixed'].append(f'{path}: {label} MULTI-FILLED {len(filled)}')
        add(f)
    def walk(el):
        prev_heading = None
        for ch in el.children:
            if not isinstance(ch, Tag): continue
            c = cls(ch)
            if ch.name in ('style', 'script') or set(c) & {'mast', 'hdr', 'foot', 'toolbar', 'note', 'scope', 'lede', 'sigcap'}: continue
            if 'sh' in c or 'bh' in c or ch.name in ('h2', 'h3'):
                prev_heading = txt(ch); continue
            if 'grp' in c:
                gh = ch.select_one(':scope > .gh'); title = txt(gh)
                sk = ch.select_one(':scope > .sketch')
                if sk is not None:   # a box to draw or write in
                    add({'id': fid(title), 'type': 'textarea', 'label': title, 'help': txt(sk.select_one('.sh'))}); prev_heading = None; continue
                add({'id': fid('sec_' + title), 'type': 'section', 'label': title}); state['lastsec'] = title
                if gh is not None: gh.extract()
                walk(ch); prev_heading = None; continue
            if 'block' in c:
                bh = ch.select_one(':scope > .bh'); title = txt(bh)
                kids = [k for k in ch.children if isinstance(k, Tag) and 'bh' not in cls(k)]
                if len(kids) == 1 and 'lines' in cls(kids[0]):
                    add({'id': fid(kids[0].get('data-field') or title), 'type': 'textarea', 'label': title}); prev_heading = None; continue
                add({'id': fid('sec_' + title), 'type': 'section', 'label': title}); state['lastsec'] = title
                if bh is not None: bh.extract()
                walk(ch); prev_heading = None; continue
            if ch.name == 'table':
                table(ch, prev_heading); prev_heading = None; continue
            if prev_heading and not (set(c) & {'sigrows', 'sigs'}):
                add({'id': fid('sec_' + prev_heading), 'type': 'section', 'label': prev_heading}); state['lastsec'] = prev_heading; prev_heading = None
            if 'f' in c or 'fl' in c: field(ch); continue
            if 'lines' in c and ch.get('data-field'): add({'id': fid(ch.get('data-field')), 'type': 'textarea', 'label': ch.get('data-field').replace('_', ' ').capitalize()}); continue
            if 'opts' in c: choice((ch.get('data-field') or 'Options').replace('_', ' ').capitalize(), ch, ch.get('data-field')); continue
            if 'sigs' in c:
                for s in ch.select('.siglabel'):
                    lb = re.sub(r'\s*/\s*(Date.*|Time.*)$', '', txt(s)).strip() or 'Signature'
                    add({'id': fid('sig_' + lb), 'type': 'signature', 'label': lb, 'required': True})
                continue
            if 'sigrows' in c:
                hd = prev_heading if prev_heading and not re.search(r'sign|approv|accept', prev_heading.lower()) else ''
                prev_heading = None
                for s in ch.select('.sigrow'):
                    lb = txt(s.select_one('.role')); lb = f'{hd}: {lb}'[:200] if hd and lb else lb
                    if lb: add({'id': fid(s.get('data-field') or 'sig_' + lb), 'type': 'signature', 'label': lb, 'required': True})
                continue
            if 'sig' in c:
                lb = re.sub(r'\s*/\s*(Date.*|Time.*)$', '', txt(ch.select_one('.siglabel'))).strip()
                if lb: add({'id': fid('sig_' + lb), 'type': 'signature', 'label': lb, 'required': True})
                continue
            if 'twocol' in c:
                sides = [k for k in ch.children if isinstance(k, Tag)]
                for k, sd in zip(sides, ('left', 'right')):
                    w = soup.new_tag('div'); k.replace_with(w); w.append(k)   # so the half itself is visited, not only what is inside it
                    state['side'] = sd; walk(w)
                state['side'] = None; continue
            was = state['half'], state['cols']
            if set(c) & {'grid', 'fr'}:
                state['half'] = not (set(c) & {'g1', 'c1'})
                n = next((int(x[1:]) for x in c if re.fullmatch(r'[gc]\d', x)), 0)
                state['cols'] = n if 2 <= n <= 5 else 0; state['br'] = True
            walk(ch); state['half'], state['cols'] = was
    state['ntab'] = len([t for t in soup.select('.sheet table') if 'ref-tbl' not in cls(t)])
    for sh in sheets: walk(sh)
    # tidy: drop sections with nothing under them, and a leading duplicate of the title
    out = []
    for i, f in enumerate(fields):
        if f['type'] == 'section' and (i + 1 >= len(fields) or fields[i + 1]['type'] in ('section', 'signature')): continue
        out.append(f)
    real = [f for f in out if f['type'] not in ('section', 'signature')]
    if not real: stats['skipped'].append(f'{path}: nothing to fill in'); return None
    src_fields = len({e.get('data-field') for e in soup.select('.sheet [data-field]')})
    base = os.path.basename(path)[:-5]
    return {'app': app, 'slug': base, 'module': MOD[app], 'name': name, 'code': code, 'description': sub, 'fields': out, '_src': src_fields, '_tables': len(soup.select('.sheet table'))}

res = []
for app in MOD:
    for p in sorted(glob.glob(f'{SRC}/{app}/*.html')):
        if p.endswith('index.html'): continue
        try: r = convert(p, app)
        except Exception as e: stats['skipped'].append(f'{p}: ERROR {e!r}'); r = None
        if r: res.append(r)
json.dump(res, open(OUT, 'w'), indent=1, ensure_ascii=False)
print(len(res), 'forms'); 
from collections import Counter
print(Counter(r['app'] for r in res)); print(Counter(f['type'] for r in res for f in r['fields']))
print('skipped:', *stats['skipped'], sep='\n  '); print('fixed-row tables:', len(stats['tables_fixed'])); print(*stats['tables_fixed'][:60], sep='\n  ')
thin = [(r['app'], r['slug'], len(r['fields']), r['_src'], r['_tables']) for r in res if len([f for f in r['fields'] if f['type'] not in ('section','signature')]) < max(3, 0.5 * r['_src'] ** 0.5)]
print('thin:', thin)
