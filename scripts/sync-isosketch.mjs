#!/usr/bin/env node
/* ===========================================================================
    Bring the IsoSketch drawing program into Draco's Piping Drawings module.

      node scripts/sync-isosketch.mjs [path-to-isosketch-repo]          copy
      node scripts/sync-isosketch.mjs [path-to-isosketch-repo] --check  verify

    The engine is copied byte for byte from <repo>/engine into
    app/public/apps/piping/ - nothing in it is edited. Draco's host files
    (isosketch-host/) replace js/host.js and are loaded ahead of the engine.
    pdf.js comes from <repo>/vendor (Import PDF). Default repo: ../isosketch.
   =========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), CHECK = args.includes('--check');
const REPO = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, '..', 'isosketch'));
const SRC = path.join(REPO, 'engine'), HOST = path.join(ROOT, 'isosketch-host'), OUT = path.join(ROOT, 'app', 'public', 'apps', 'piping');
const ANCHOR = '<script src="js/catalog.js"></script>';
const INJECT = '<!-- Added by Draco scripts/sync-isosketch.mjs. -->\n<script src="draco-bridge.js"></script>\n';
const CSS_ANCHOR = '<link rel="stylesheet" href="css/host.css">';

const die = (m) => { console.error(`\nsync-isosketch: ${m}\n`); process.exit(1); };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (dir, base = dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); e.isDirectory() ? walk(p, base, out) : out.push(path.relative(base, p)); } return out; };

if (!fs.existsSync(SRC)) die(`cannot find the drawing program at ${SRC}`);
const ENGINE = walk(SRC).filter((f) => f !== 'README.md' && f !== 'index.html' && f !== path.join('js', 'host.js'));

if (CHECK) {
  const bad = ENGINE.filter((f) => !fs.existsSync(path.join(OUT, f)) || sha(path.join(OUT, f)) !== sha(path.join(SRC, f)));
  for (const f of ['draco-bridge.js', 'draco.css']) if (!fs.existsSync(path.join(OUT, f)) || sha(path.join(OUT, f)) !== sha(path.join(HOST, f))) bad.push(f);
  if (bad.length) die(`app/public/apps/piping is out of date:\n  ${bad.join('\n  ')}\n  Run node scripts/sync-isosketch.mjs`);
  console.log(`Piping Drawings matches ${SRC} (${ENGINE.length} engine files).`); process.exit(0);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true });
fs.rmSync(path.join(OUT, 'README.md'), { force: true });
fs.copyFileSync(path.join(HOST, 'host.js'), path.join(OUT, 'js', 'host.js'));
for (const f of ['draco-bridge.js', 'draco.css']) fs.copyFileSync(path.join(HOST, f), path.join(OUT, f));
fs.mkdirSync(path.join(OUT, 'vendor'), { recursive: true });
for (const f of ['pdf.min.js', 'pdf.worker.min.js']) {
  const from = path.join(REPO, 'vendor', f); if (!fs.existsSync(from)) die(`cannot find ${from} (Import PDF needs pdf.js)`);
  fs.copyFileSync(from, path.join(OUT, 'vendor', f));
}
let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
if (!html.includes(ANCHOR) || !html.includes(CSS_ANCHOR)) die('engine index.html changed shape - update the anchors in this script.');
html = html.replace(ANCHOR, INJECT + ANCHOR).replace(CSS_ANCHOR, `${CSS_ANCHOR}\n<link rel="stylesheet" href="draco.css">`)
  .replace(/<title>[\s\S]*?<\/title>/, '<title>Piping Drawings</title>');
fs.writeFileSync(path.join(OUT, 'index.html'), html);
const ver = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
fs.writeFileSync(path.join(OUT, 'GENERATED.txt'), `Copied by scripts/sync-isosketch.mjs from IsoSketch ${ver} (${REPO}).\nDo not edit; change the IsoSketch engine or isosketch-host/ and run the script again.\n`);
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ isosketch: ver }));
console.log(`Piping Drawings: IsoSketch ${ver}, ${ENGINE.length} engine files copied.`);
