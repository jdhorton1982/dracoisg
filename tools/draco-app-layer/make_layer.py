"""Put one Draco app onto the Draco design system.
usage: python3 make_layer.py <repo_dir> "<App Name>" <INITIALS> <#accent> <legacy_dir_name>"""
import sys, re, shutil, subprocess, pathlib
repo, name, initials, accent, legacy = sys.argv[1:6]
extra = sys.argv[6] if len(sys.argv) > 6 else ""
R = pathlib.Path(repo); here = pathlib.Path(__file__).parent
www = R / 'www'; idx = www / 'index.html'
css = (here / 'template.css').read_text()
css = css.replace('{{NAME}}', name).replace('{{ACCENT}}', accent).replace('{{LEGACY}}', f'legacy/{legacy}/')
css = css.replace('<i aria-hidden="true">HP</i>', f'<i aria-hidden="true">{initials}</i>')
if extra:
    css = css.replace('  --font-display: \'Sora\'', '  /* app-specific */\n  ' + extra + '\n  --font-display: \'Sora\'', 1)
(www / 'draco-design.css').write_text(css)
shutil.copy(here / 'draco-dragon-mark.png', www / 'draco-dragon-mark.png')
# legacy snapshot of the current index.html
L = R / 'legacy' / legacy / 'www'; L.mkdir(parents=True, exist_ok=True)
(L / 'index.html').write_text(subprocess.check_output(['git', '-C', str(R), 'show', 'HEAD:www/index.html']).decode('utf-8'))
(R / 'legacy' / legacy / 'README.md').write_text(f"""# Previous design — kept for reference

{name} moved onto the **Draco Industrial design system** on 2026-11-26 (branch `draco-design`).

- `www/index.html` — the app exactly as it was before the Draco layer was added.

The Draco change is one stylesheet, `www/draco-design.css`, plus the sidebar brand
block and a theme toggle in `www/index.html`. Removing the
`<link rel="stylesheet" href="draco-design.css">` line returns the previous look.
""")
s = idx.read_text(encoding='utf-8')
# fonts
m = re.search(r'<link href="https://fonts\.googleapis\.com/css2\?family=([^"]*)" rel="stylesheet">', s)
assert m, 'font link not found'
if 'family=Sora' not in m.group(0):
    s = s.replace(m.group(0), m.group(0).replace('css2?family=', 'css2?family=Sora:wght@500;600;700&family=Figtree:wght@400;500;600;700&family=', 1), 1)
if 'IBM+Plex+Mono' not in s[:s.index('</head>')]:
    s = s.replace('&display=swap" rel="stylesheet">', '&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">', 1)
inject = '''<!-- Draco design layer: this app on the Draco Industrial design system.
     Loaded last so it wins over the inline styles above. Remove this link (and
     the theme script) to return to the previous design, kept in legacy/LEGACY/. -->
<script>
try { var t0 = localStorage.getItem('draco-theme'); if (t0 === 'glass' || t0 === 'frost') document.documentElement.classList.add('theme-' + t0); } catch (e) {}
var DRACO_THEMES = [['light', 'Classic'], ['glass', 'Dark glass'], ['frost', 'Light glass']];
function dracoThemeNow() { var c = document.documentElement.classList; return c.contains('theme-glass') ? 'glass' : c.contains('theme-frost') ? 'frost' : 'light'; }
function dracoThemeLabel() { var b = document.getElementById('draco-theme-label'), n = dracoThemeNow(); if (b) for (var i = 0; i < DRACO_THEMES.length; i++) if (DRACO_THEMES[i][0] === n) b.textContent = 'Theme: ' + DRACO_THEMES[i][1]; }
function toggleDracoTheme() {
  var n = dracoThemeNow(), i = 0;
  for (var k = 0; k < DRACO_THEMES.length; k++) if (DRACO_THEMES[k][0] === n) i = (k + 1) % DRACO_THEMES.length;
  var next = DRACO_THEMES[i][0], c = document.documentElement.classList;
  c.toggle('theme-glass', next === 'glass'); c.toggle('theme-frost', next === 'frost');
  try { localStorage.setItem('draco-theme', next); } catch (e) {}
  dracoThemeLabel();
}
window.addEventListener('DOMContentLoaded', function () { dracoThemeLabel(); });
</script>
<link rel="stylesheet" href="draco-design.css">
'''.replace('LEGACY', legacy)
if 'draco-design.css' not in s:
    i = s.index('</head>'); s = s[:i] + inject + s[i:]
# brand block in the workspace sidebar
brand_re = re.compile(r'(<div class="app-brand">\s*)<img class="brand-mark"[^>]*>\s*<span class="brand-word">.*?</span></span>', re.S)
assert brand_re.search(s) or 'draco-brand' in s, 'brand block not found'
s = brand_re.sub(lambda mm: mm.group(1) + f'''<span class="draco-brand">
        <img class="draco-dragon" src="draco-dragon-mark.png" alt="Draco">
        <span class="draco-names"><span class="draco-app"><i aria-hidden="true">{initials}</i>{name}</span><span class="draco-suite">Draco Suite</span></span>
      </span>''', s, count=1)
# theme toggle in the account menu
sec = re.search(r'\n(\s*)<button onclick="openSecurity\(\)">.*?</button>', s)
if not sec:
    pop = s.index('class="acct-menu-pop"')
    sec = re.compile(r'\n(\s*)<button onclick="[^"]+">.*?</button>').search(s, pop)
assert sec, 'account menu not found'
if 'toggleDracoTheme()"' not in s.split('</head>',1)[1]:
    icon = next((i for i in ('ic-bolt', 'ic-sun', 'ic-lock', 'ic-shield') if f'id="{i}"' in s), 'ic-lock')
    s = s.replace(sec.group(0), sec.group(0) + f'\n{sec.group(1)}<button onclick="toggleDracoTheme()"><svg><use href="#{icon}"/></svg><span id="draco-theme-label">Theme: Classic</span></button>', 1)
idx.write_text(s, encoding='utf-8')
print('ok', name)
