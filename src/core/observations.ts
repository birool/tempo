import { restChecker } from './activities';
import { dayStats } from './stats';
import { dayKey, spentByTask } from './tasks';
import { HOUR, MIN, activeMs, addDays, endOf, entriesInRange, fmtDuration } from './time';
import type { Category, Entry, ID, Task } from './types';

/**
 * Short, plain observations about one day, set against the person's own recent days. Never a score, a target or a
 * pep talk: what is different, said once, and only when there is enough history to say it. Pure.
 */

export interface Observation {
  id: string;
  text: string;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** Category time per day for the `n` days before `day`, for the days that had anything tracked. */
function history(entries: Entry[], day: number, now: number, n = 28): Map<ID | null, number>[] {
  const out: Map<ID | null, number>[] = [];
  for (let i = 1; i <= n; i++) {
    const d = addDays(day, -i);
    const st = dayStats(entries, d, now);
    if (st.total < 30 * MIN) continue;
    out.push(new Map(st.byCategory.map((c) => [c.categoryId, c.ms])));
  }
  return out;
}

/** The longest run of back-to-back entries (gaps under ten minutes do not break it), by active time. */
export function longestStretch(list: Entry[], now: number): { ms: number; entry: Entry } | null {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  let best: { ms: number; entry: Entry } | null = null;
  let run = 0;
  let first: Entry | null = null;
  let prevEnd = -Infinity;
  for (const e of sorted) {
    if (e.start - prevEnd > 10 * MIN) { run = 0; first = e; }
    run += activeMs(e, now);
    first ??= e;
    prevEnd = Math.max(prevEnd, endOf(e, now));
    if (!best || run > best.ms) best = { ms: run, entry: first };
  }
  return best;
}

export function dayObservations(entries: Entry[], tasks: Task[], categories: Category[], day: number, now: number, max = 3): Observation[] {
  // Sleep is not a "stretch" worth noticing and would always be the biggest category, so the waking day is what gets described.
  const isRest = restChecker(categories);
  const real = entries.filter((e) => e.source !== 'sample' && !isRest(e));
  const list = entriesInRange(real, day, addDays(day, 1), now);
  if (list.length < 2) return [];
  const out: Observation[] = [];
  const name = (id: ID | null): string => (id ? categories.find((c) => c.id === id)?.name ?? 'Other' : 'Uncategorised');
  const st = dayStats(list, day, now);
  const past = history(real, day, now);

  // Where today differs from a usual day, in the person's own numbers.
  if (past.length >= 5) {
    let pick: { id: ID | null; today: number; usual: number } | null = null;
    for (const c of st.byCategory) {
      if (c.categoryId === null) continue;
      const usual = median(past.map((m) => m.get(c.categoryId) ?? 0));
      if (c.ms >= usual * 1.5 && c.ms - usual >= 30 * MIN && (!pick || c.ms - usual > pick.today - pick.usual)) pick = { id: c.categoryId, today: c.ms, usual };
    }
    if (pick) out.push({ id: `more-${pick.id}`, text: `More ${name(pick.id)} than usual: ${fmtDuration(pick.today)}, against about ${fmtDuration(Math.max(pick.usual, MIN))} on a typical day.` });
  }

  // How often the day changed activity, against recent days.
  const counts: number[] = [];
  for (let i = 1; i <= 28; i++) {
    const n = entriesInRange(real, addDays(day, -i), addDays(day, -i + 1), now).length;
    if (n >= 2) counts.push(n);
  }
  if (counts.length >= 5) {
    const usual = median(counts);
    if (list.length >= 6 && list.length >= usual * 1.6) out.push({ id: 'switches', text: `${list.length} separate activities today; a typical day has about ${usual}.` });
  }

  // Plan against what happened, for tasks that were finished.
  const spent = spentByTask(list, now);
  const key = dayKey(day);
  const over = tasks
    .filter((t) => !t.deleted && t.day === key && t.done && t.estimate)
    .map((t) => ({ t, ms: spent.get(t.id) ?? 0 }))
    .filter((x) => x.ms >= (x.t.estimate as number) * MIN * 1.25 && x.ms - (x.t.estimate as number) * MIN >= 10 * MIN)
    .sort((a, b) => b.ms - (b.t.estimate as number) * MIN - (a.ms - (a.t.estimate as number) * MIN))[0];
  if (over) out.push({ id: `plan-${over.t.id}`, text: `${over.t.title} took ${fmtDuration(over.ms)}; you planned ${fmtDuration((over.t.estimate as number) * MIN)}. Worth remembering for next time.` });

  // The longest unbroken stretch, when it was long enough to notice.
  const long = longestStretch(list, now);
  if (long && long.ms >= 2 * HOUR) out.push({ id: 'stretch', text: `Your longest stretch without a break was ${fmtDuration(long.ms)}${long.entry.title ? `, starting with ${long.entry.title}` : ''}.` });

  return out.slice(0, max);
}
