// What a QC record says about the work: passed, failed, waiting, or an open
// item (NCR, punch, observation). Every trade names its result fields its own
// way (result, test_result, rt_result, megger_result...), so the record's
// outcome is its final result: the `result` field when filled in, otherwise
// the last filled-in result field in the tab's column order (a weld's R2
// repair shot comes after its RT shot).
import type { QcRecord, QcTab } from './qc';
import { CLOSED, OPEN_TABS } from './turnover';

export type Outcome = 'pass' | 'fail' | 'pending' | null;

const FAIL = /^(fail|failed|reject|rejected|rej|not acceptable|non-conforming|correction notice|unsafe|above tolerance|below tolerance|failed to lift|leaking|plugged|issues)\b/i;
const PEND = /^(pending|retest|re-shoot|repair|repair required|rework|outstanding|not tested|conditional|started|not started)\b/i;
const PASS = /^(pass|accept|accepted|acc|approved|conforming|within tolerance|released|safe|repaired|retorqued|corrected)\b/i;

export function finalResult(t: QcTab | undefined, r: QcRecord): string {
  const main = String(r.data.result ?? '').trim();
  if (main) return main;
  const keys = (t?.cols ?? []).map((c) => c.key).filter((k) => /_result$/.test(k));
  let last = '';
  for (const k of keys) { const v = String(r.data[k] ?? '').trim(); if (v) last = v; }
  return last;
}

export function outcome(t: QcTab | undefined, r: QcRecord): Outcome {
  const v = finalResult(t, r);
  if (!v) return null;
  if (FAIL.test(v)) return 'fail';
  if (PEND.test(v)) return 'pending';
  if (PASS.test(v)) return 'pass';
  return null;
}

/** An NCR, punch item, observation or similar that is not closed. */
export const isOpenItem = (r: QcRecord) => OPEN_TABS.has(r.tab) && !CLOSED.test(String(r.data.status ?? ''));
