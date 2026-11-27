// Estimate math from Black Bull's estimate.js (calcEstimate / calcLine /
// loadedRate / gcQty), unchanged so imported estimates price the same.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;

export const SCEN: [string, string][] = [['cons', 'Conservative'], ['base', 'Base Case'], ['agg', 'Aggressive']];
const N = (v: unknown) => { const x = parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return isNaN(x) ? 0 : x; };
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0);

export interface EstLine { id: string; item: string; div: string; pkg: string; desc: string; qty: number | string; unit: string;
  matUnit: number | string; mhUnit: number | string; craft: string; equipUnit: number | string; subUnit: number | string;
  perform: string; deduct?: string; basis?: string }
export interface Estimate extends Any {
  name: string; rev: string; status: string; scenario?: string; inputs: Any; markups: Any[]; divisions: { div: string; name: string }[];
  lines: EstLine[]; gc: { durationDays: number; activeMonths: number; lines: Any[] }; labor: Any; alternates?: Any[]; assumptions?: Any[];
}

export function loadedRate(est: Estimate, code: string) {
  const r = (est.labor?.rates ?? []).find((x: Any) => x.code === code); if (!r) return 0;
  const useDB = (N(r.dbBase) + N(r.dbFringe)) > (N(r.mktBase) + N(r.mktFringe));
  const eb = useDB ? N(r.dbBase) : N(r.mktBase), ef = useDB ? N(r.dbFringe) : N(r.mktFringe);
  return eb * (1 + N(est.labor?.burden)) + ef + N(est.labor?.perDiem);
}
export function calcLine(est: Estimate, l: EstLine) {
  const qty = N(l.qty); const mat = qty * N(l.matUnit); const mh = qty * N(l.mhUnit); const rate = loadedRate(est, l.craft);
  const lab = mh * rate * (N(est.labor?.productivity) || 1); const eq = qty * N(l.equipUnit); const sub = qty * N(l.subUnit);
  const ohp = l.perform === 'Sub' ? (mat + lab + eq) * N(est.inputs?.subOHP) : 0;
  return { mat, mh, rate, lab, eq, sub, ohp, total: mat + lab + eq + sub + ohp };
}
export function gcQty(est: Estimate, g: Any) {
  const dm = N(est.gc?.durationDays) / (365.25 / 12);
  return g.qty === 'DUR' ? dm : g.qty === 'ACT' ? N(est.gc?.activeMonths) : N(g.qty);
}

export function calcEstimate(est: Estimate) {
  const lines = (est.lines ?? []).map((l) => ({ ...l, ...calcLine(est, l) }));
  const byDiv: Record<string, { mat: number; lab: number; eq: number; sub: number; ohp: number; total: number; mh: number }> = {};
  for (const x of lines) {
    const d = byDiv[x.div] ?? (byDiv[x.div] = { mat: 0, lab: 0, eq: 0, sub: 0, ohp: 0, total: 0, mh: 0 });
    d.mat += x.mat; d.lab += x.lab; d.eq += x.eq; d.sub += x.sub; d.ohp += x.ohp; d.total += x.total; d.mh += x.mh;
  }
  const direct = sum(lines, (x) => x.total), mat = sum(lines, (x) => x.mat), mh = sum(lines, (x) => x.mh);
  const gcLines = (est.gc?.lines ?? []).map((g) => { const q = gcQty(est, g); return { ...g, q, ext: q * N(g.rate) }; });
  const gcTotal = sum(gcLines, (g) => g.ext);
  const field = direct + gcTotal;
  const scenarios: Record<string, { steps: { name: string; pct: number; amt: number; basis?: string }[]; bid: number; multiplier: number; markup: number }> = {};
  for (const [k] of SCEN) {
    let run = field, mult = 1; const steps: { name: string; pct: number; amt: number; basis?: string }[] = [];
    for (const m of est.markups ?? []) {
      const r = N(m[k]); let amt;
      if (m.on === 'materials') amt = mat * r; else { amt = run * r; mult *= (1 + r); }
      steps.push({ name: m.name, pct: r, amt, basis: m.basis }); run += amt;
    }
    scenarios[k] = { steps, bid: Math.round(run), multiplier: mult, markup: run - field };
  }
  const sel = scenarios[est.scenario || 'base'];
  const gsf = N(est.inputs?.gsf), units = N(est.inputs?.units);
  const alternates = (est.alternates ?? []).map((a: Any) => {
    const items = (a.items ?? []).map((it: Any) => {
      let lt = it.lineTotal; if (it.ref) { const ln = lines.find((x) => x.item === it.ref); if (ln) lt = ln.total; }
      return { ...it, lt, credit: N(lt) * N(it.pct) };
    });
    const net = sum(items, (i: Any) => i.credit);
    return { ...a, items, net, credit: Math.round(net * sel.multiplier) };
  });
  return { lines, byDiv, direct, mat, mh, lab: sum(lines, (x) => x.lab), eq: sum(lines, (x) => x.eq), sub: sum(lines, (x) => x.sub),
    gcLines, gcTotal, field, scenarios, sel, perGSF: gsf ? sel.bid / gsf : 0, perUnit: units ? sel.bid / units : 0, alternates };
}
