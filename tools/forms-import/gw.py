# Converts the GroundworkQC / GreentagQC forms.json into Draco form definitions.
import json, re, sys
G = json.load(open(sys.argv[1]))['forms']; T = json.load(open(sys.argv[2]))['forms']
forms = {f['id']: f for f in T}; forms.update({f['id']: f for f in G})   # Groundwork wins where both carry a form
def module(i):
    p, n = i.split('-'); n = int(n)
    if p == 'CS': return 'civil_qc' if n <= 104 else 'building_qc'
    if p == 'EL': return 'electrical_qc'
    if p == 'ME': return 'hvac_plumbing_qc'
    if p == 'FC': return 'building_qc' if n <= 402 else 'commissioning_qc'
    if p == 'QA': return 'quality_program'
    if p == 'SF': return 'safety' if n in (501, 509, 512) else None   # the rest are already in Draco's safety pack
    return None
slug = lambda s: re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')[:44] or 'f'
out = []
for i in sorted(forms):
    f = forms[i]; mod = module(i)
    if not mod: continue
    fields = []; used = set()
    def fid(b):
        k = slug(b); n = 2; x = k
        while x in used: x = f'{k}_{n}'; n += 1
        used.add(x); return x
    for b in f['blocks']:
        t = b['type']; title = (b.get('title') or b.get('label') or '').strip()
        if t == 'section': fields.append({'id': fid('sec_' + title), 'type': 'section', 'label': title[:200]})
        elif t == 'info':
            if title and title.lower() not in ('general information',): fields.append({'id': fid('sec_' + title), 'type': 'section', 'label': title[:200]})
            for row in b['rows']:
                for c in row:
                    lab = c['label'].strip(); l = lab.lower()
                    if l == 'project': continue
                    typ = 'date' if re.fullmatch(r'(.* )?date( .*)?', l) and not re.search(r'time|/|&', l) else 'text'
                    fields.append({'id': fid(lab), 'type': typ, 'label': lab[:200], **({'width': 'half'} if len(row) > 1 else {})})
        elif t == 'table':
            fields.append({'id': fid(title or 'table'), 'type': 'table', 'label': (title or 'Entries')[:200], 'columns': [c['label'][:60] for c in b['columns']][:14]})
        elif t == 'options':
            opts = [o['label'] for o in b['options']]
            low = [o.lower() for o in opts]
            single = low == ['yes', 'no'] or set(low) <= {'yes', 'no', 'n/a', 'pass', 'fail', 'accept', 'reject', 'accepted', 'rejected'}
            fields.append({'id': fid(title), 'type': 'yesno' if low == ['yes', 'no'] else 'picklist' if single else 'multi', 'label': title[:200], **({} if low == ['yes', 'no'] else {'options': opts})})
        elif t == 'textarea': fields.append({'id': fid(title or 'notes'), 'type': 'textarea', 'label': (title or 'Notes')[:200]})
        elif t == 'checklist':
            cols = [c['label'] for c in b['cols']]
            fields.append({'id': fid('sec_' + title), 'type': 'section', 'label': title[:200]})
            for it in b['items']:
                txt = (('[' + it['point'] + '] ') if it.get('point') else '') + it['text'].strip()
                fields.append({'id': fid(txt), 'type': 'picklist', 'label': txt[:200], 'options': cols})
        elif t == 'signoff':
            if b.get('result'): fields.append({'id': fid('overall_result'), 'type': 'picklist', 'label': 'Overall result', 'options': ['Accepted', 'Rejected']})
            for r in b['roles']: fields.append({'id': fid('sig_' + r['role']), 'type': 'signature', 'label': r['role'][:200], 'required': True})
    fields = [x for k, x in enumerate(fields) if not (x['type'] == 'section' and (k + 1 >= len(fields) or fields[k + 1]['type'] in ('section', 'signature')))]
    out.append({'key': f'{mod}.{slug(i)}', 'module': mod, 'name': f['title'], 'prefix': i.replace('-', ''), 'version': '1', 'description': f.get('purpose', ''), 'fields': fields[:300]})
json.dump(out, open(sys.argv[3], 'w'), ensure_ascii=False, separators=(',', ':'))
import collections; print(len(out), collections.Counter(o['module'] for o in out), collections.Counter(x['type'] for o in out for x in o['fields']), max(len(o['fields']) for o in out))
