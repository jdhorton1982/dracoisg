#!/usr/bin/env node
/* ===========================================================================
    Bring a QC app's record tabs into Draco as a Draco module.

      node scripts/sync-qc-config.mjs welding    [path-to-hotpass-repo]
      node scripts/sync-qc-config.mjs electrical [path-to-sparkyqc-repo]
      node scripts/sync-qc-config.mjs mechanical|turnaround|shop [repo path]

    Hot Pass and Sparky QC are driven by MODULE_CONFIG: each record tab is a key,
    a label and a list of columns (TAB_GROUPS orders the sidebar, TAB_META and
    TAB_DESCRIPTIONS name and describe tabs, NESTED_TABS holds sub-tabs,
    JB_SECTION_ORDER the job book). This reads those definitions out of the
    app's www/index.html with a real JavaScript parser, pulls in every constant
    they refer to (option lists such as PIPE_SIZES), evaluates just that in a
    sandbox and writes the result as plain JSON to app/src/qc/<module>.json.
    Functions in the config are dropped; nothing in the app is changed.
   =========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = {
  welding: { repo: 'hotpass', key: 'welding_qc', app: 'Hot Pass QC' },
  electrical: { repo: 'sparkyqc', key: 'electrical_qc', app: 'Sparky QC' },
  mechanical: { repo: 'millwrightqc', key: 'mechanical_qc', app: 'Millwright QC' },
  turnaround: { repo: 'turnaroundqc', key: 'turnaround_qc', app: 'Turnaround QC' },
  shop: { repo: 'codeshopqc', key: 'shop_qc', app: 'CodeShop QC' },
};
const which = process.argv[2];
const mod = MODULES[which];
if (!mod) { console.error(`usage: node scripts/sync-qc-config.mjs <${Object.keys(MODULES).join('|')}> [repo path]`); process.exit(1); }
const REPO = path.resolve(process.argv[3] ?? path.join(ROOT, '..', mod.repo));
const HTML = path.join(REPO, 'www', 'index.html');
if (!fs.existsSync(HTML)) { console.error(`cannot find ${HTML}`); process.exit(1); }
const WANT = ['MODULE_CONFIG', 'TAB_GROUPS', 'TAB_META', 'TAB_DESCRIPTIONS', 'NESTED_TABS', 'JB_SECTION_ORDER'];

// Inline scripts only (src= scripts are libraries).
const html = fs.readFileSync(HTML, 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);

// Top-level declarations by name, from every inline script.
const decls = new Map();
for (const src of scripts) {
  let ast;
  try { ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true }); } catch { continue; }
  for (const node of ast.body) {
    if (node.type === 'VariableDeclaration') {
      for (const d of node.declarations) if (d.id.type === 'Identifier' && d.init) decls.set(d.id.name, { src: src.slice(d.init.start, d.init.end), init: d.init });
    } else if (node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' && node.expression.left.type === 'Identifier') {
      decls.set(node.expression.left.name, { src: src.slice(node.expression.right.start, node.expression.right.end), init: node.expression.right });
    } else if (node.type === 'FunctionDeclaration' && node.id) {
      decls.set(node.id.name, { src: src.slice(node.start, node.end), init: node, fn: true });
    }
  }
}

// Everything the wanted definitions refer to, recursively (data only; functions become stubs).
const need = new Set(); const order = [];
function visit(name) {
  if (need.has(name) || !decls.has(name)) return;
  need.add(name);
  const d = decls.get(name);
  if (!d.fn) walk.full(d.init, (n) => { if (n.type === 'Identifier') visit(n.name); });
  order.push(name);
}
WANT.forEach(visit);
const found = WANT.filter((w) => decls.has(w));
if (!found.includes('MODULE_CONFIG')) { console.error('MODULE_CONFIG not found in ' + HTML); process.exit(1); }

const code = order.map((n) => decls.get(n).fn ? `var ${n} = function () { return null; };` : `var ${n} = (${decls.get(n).src});`).join('\n');
const sandbox = { console: { log() {}, warn() {} }, Math, Date, JSON, Object, Array, String, Number, Boolean, RegExp, Set, Map };
sandbox.window = sandbox; sandbox.document = new Proxy({}, { get: () => () => null });
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { timeout: 2000 });

const out = { module: mod.key, source: null, synced_at: new Date().toISOString().slice(0, 10) };
// App names never show inside Draco: modules are named by what they do.
const BRANDS = [[/Hot ?Pass QC|Hot ?Pass/g, 'Welding QC'], [/Sparky ?QC|Sparky/g, 'Electrical QC'], [/Iso ?Sketch/g, 'Piping Drawings'],
  [/Volt ?Sketch/g, 'Electrical Drawings'], [/Millwright ?QC/g, 'Mechanical QC'], [/Turnaround ?QC/g, 'Turnaround QC'], [/CodeShop ?QC/g, 'Fabrication Shop QC'],
  [/ROW ?QC/g, 'Pipeline Progress'], [/GreenTag ?QC/gi, 'Quality Program'], [/LaydownMC/g, 'Materials'], [/SubmittalHQ/g, 'Submittals']];
const scrub = (v) => BRANDS.reduce((x, [re, to]) => x.replace(re, to), v);
for (const w of found) out[w] = JSON.parse(JSON.stringify(sandbox[w], (_k, v) => (typeof v === 'function' ? undefined : typeof v === 'string' ? scrub(v) : v)));
out.source = scrub(mod.app);
// Hand-built screens in the source app carry no columns: they are not record tabs here.
out.SPECIAL = {};
for (const [k, t] of Object.entries(out.MODULE_CONFIG)) if (!Array.isArray(t.cols) || !t.cols.length) { out.SPECIAL[k] = t.label ?? k; delete out.MODULE_CONFIG[k]; }
// An app with no sidebar groups (the shop app) is grouped by each tab's scope.
if (!out.TAB_GROUPS) {
  const SCOPE = { shop: 'Shop Authorization', item: 'Item Package', job: 'Job Records' };
  const groups = new Map();
  for (const [k, t] of Object.entries(sandbox.MODULE_CONFIG)) {
    const g = SCOPE[t.scope] ?? 'Records'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(k);
  }
  out.TAB_GROUPS = [{ label: 'Setup', tabs: ['info'] }, ...[...groups].map(([label, tabs]) => ({ label, tabs })), { label: 'Closeout', tabs: ['forms', 'turnover'] }];
  out.TAB_META ??= Object.fromEntries(Object.entries(sandbox.MODULE_CONFIG).map(([k, t]) => [k, { label: scrub(t.label ?? k) }]));
  out.TAB_DESCRIPTIONS ??= {}; out.NESTED_TABS ??= {};
  out.JB_SECTION_ORDER ??= Object.entries(out.MODULE_CONFIG).map(([k, t]) => [k, t.label]);
}
const tabs = Object.keys(out.MODULE_CONFIG);
fs.mkdirSync(path.join(ROOT, 'app', 'src', 'qc'), { recursive: true });
const file = path.join(ROOT, 'app', 'src', 'qc', `${mod.key}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(`${mod.app} → ${path.relative(ROOT, file)}: ${tabs.length} tabs (${found.join(', ')}), ${order.length - found.length} supporting definitions.`);
