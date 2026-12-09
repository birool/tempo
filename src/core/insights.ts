import { threadKey } from './threads';
import { DAY, HOUR, MIN, activeMs, addDays, dayChange, endOf, entriesInRange, fmtDuration, startOfDay, weekKey } from './time';
import type { Category, Entry, Goal, GoalScope, ID } from './types';

/** Everything the Insights screen and the Today goal rows show. Pure: given entries and a clock, no hidden state. */

/* ---------- periods ---------- */

/** Monday 00:00 of the week containing `ts`. */
export const weekStart = (ts: number): number => {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};

export const weekRange = (ts: number): { from: number; to: number } => {
  const from = weekStart(ts);
  return { from, to: addDays(from, 7) };
};

/** The reflection key for the week containing `ts`. */
export const weekId = (ts: number): string => weekKey(ts);

/* ---------- statistics for a period ---------- */

export interface CategoryTime {
  categoryId: ID | null;
  ms: number;
  sessions: number;
}

export interface WorkTime {
  key: string;
  title: string;
  categoryId: ID | null;
  ms: number;
  sessions: number;
}

export interface PeriodStats {
  from: number;
  to: number;
  /** Everything tracked, rest included. */
  total: number;
  /** Rest (sleep, naps): kept out of the categories, the longest stretch and the hour view, so they describe the waking day. */
  rest: number;
  /** Days that have any rest tracked, so "average rest" is per night, not per day of the period. */
  restDays: number;
  /** What was tracked while awake: `total` minus `rest`. */
  awake: number;
  /** Days that have tracked time but under three hours, which makes a "tracked every day" claim hollow. */
  thinDays: number;
  breaks: number;
  sessions: number;
  /** Days in the period that have any tracked time, and how many days have passed so far (never beyond the period). */
  trackedDays: number;
  elapsedDays: number;
  byCategory: CategoryTime[];
  byWork: WorkTime[];
  /** Active time per day, oldest first. */
  days: { day: number; ms: number; rest: number; byCategory: Map<ID | null, number> }[];
  /** Active milliseconds in each hour of the day (0–23), summed over the period. */
  hours: number[];
  longest: { ms: number; entry: Entry } | null;
  /** Sessions shorter than ten minutes. */
  shortSessions: number;
}

const short = (e: Entry, now: number): boolean => activeMs(e, now) < 10 * MIN;

export function periodStats(entries: Entry[], from: number, to: number, now: number, isRest: (e: Entry) => boolean = () => false): PeriodStats {
  const list = entriesInRange(entries, from, to, now);
  const dayStarts: number[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) dayStarts.push(d);
  const days = dayStarts.map((day) => ({ day, ms: 0, rest: 0, byCategory: new Map<ID | null, number>() }));
  const cats = new Map<ID | null, CategoryTime>();
  const work = new Map<string, WorkTime>();
  const hours = new Array<number>(24).fill(0);
  let total = 0;
  let restTotal = 0;
  let breaks = 0;
  let sessions = 0;
  let shorts = 0;
  let longest: PeriodStats['longest'] = null;

  for (const e of list) {
    const active = activeMs(e, now, from, to);
    if (active <= 0) continue;
    const span = Math.min(endOf(e, now), to) - Math.max(e.start, from);
    total += active;
    breaks += Math.max(0, span - active);
    sessions++;
    if (isRest(e)) {
      restTotal += active;
      for (const d of days) d.rest += activeMs(e, now, d.day, addDays(d.day, 1));
      continue;
    }
    if (short(e, now)) shorts++;
    const ct = cats.get(e.categoryId) ?? { categoryId: e.categoryId, ms: 0, sessions: 0 };
    ct.ms += active;
    ct.sessions++;
    cats.set(e.categoryId, ct);
    if (e.title.trim()) {
      const key = threadKey(e.title, e.categoryId);
      const w = work.get(key) ?? { key, title: e.title.trim(), categoryId: e.categoryId, ms: 0, sessions: 0 };
      w.ms += active;
      w.sessions++;
      work.set(key, w);
    }
    const whole = activeMs(e, now);
    if (!longest || whole > longest.ms) longest = { ms: whole, entry: e };
    for (const d of days) {
      const to2 = addDays(d.day, 1);
      const part = activeMs(e, now, d.day, to2);
      if (part <= 0) continue;
      d.ms += part;
      d.byCategory.set(e.categoryId, (d.byCategory.get(e.categoryId) ?? 0) + part);
      spreadOverHours(e, now, d.day, to2, hours);
    }
  }
  const elapsedDays = Math.max(0, Math.min(days.length, Math.ceil((Math.min(now, to) - from) / DAY)));
  const past = days.filter((d) => d.day <= now);
  return {
    from, to, total, rest: restTotal, restDays: days.filter((d) => d.rest >= 30 * MIN).length, awake: total - restTotal,
    thinDays: past.filter((d) => d.ms + d.rest >= MIN && d.ms + d.rest < 3 * HOUR && d.day + DAY <= now).length,
    breaks, sessions,
    trackedDays: days.filter((d) => d.ms + d.rest >= MIN).length,
    elapsedDays,
    byCategory: [...cats.values()].sort((a, b) => b.ms - a.ms),
    byWork: [...work.values()].sort((a, b) => b.ms - a.ms),
    days, hours, longest, shortSessions: shorts,
  };
}

/** Adds an entry's active time to the clock hour it happened in; breaks are not counted. */
function spreadOverHours(e: Entry, now: number, from: number, to: number, hours: number[]): void {
  const f = Math.min(endOf(e, now), to);
  for (let t = Math.max(e.start, from); t < f; ) {
    const d = new Date(t);
    const hourEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
    const end = Math.min(f, Math.max(hourEnd, t + 1));
    hours[d.getHours()] += activeMs(e, now, t, end);
    t = end;
  }
}

/* ---------- plain-language findings ---------- */

export interface Finding {
  id: string;
  tone: 'good' | 'note' | 'tip';
  text: string;
}

const pct = (n: number): string => `${Math.round(n * 100)}%`;
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;

/** The three consecutive hours that hold the most active time, or null when there is too little data to say. */
export function bestWindow(hours: number[], minTotal = 3 * HOUR): { start: number; end: number; share: number } | null {
  const total = hours.reduce((n, v) => n + v, 0);
  if (total < minTotal) return null;
  let best = -1;
  let at = 0;
  for (let h = 0; h < 22; h++) {
    const sum = hours[h] + hours[h + 1] + hours[h + 2];
    if (sum > best) {
      best = sum;
      at = h;
    }
  }
  return { start: at, end: at + 3, share: best / total };
}

/** The 24 clock hours listed from the hour the day starts, so a day that starts at 06:00 reads 06, 07 … 05. */
export const rotateHours = (hours: number[], by: number): number[] => hours.map((_, i) => hours[(i + by) % 24]);

export function findings(cur: PeriodStats, prev: PeriodStats | null, categories: Map<ID, Category>, weekly = true, partial = false): Finding[] {
  const ref = weekly ? (partial ? 'the same point last week' : 'the previous week') : 'the previous period';
  const out: Finding[] = [];
  const name = (id: ID | null): string => (id ? categories.get(id)?.name ?? 'Uncategorised' : 'No category');
  if (cur.total < 30 * MIN) return [{ id: 'thin', tone: 'note', text: 'Track a few more sessions and patterns will show up here.' }];

  // Shares are of the waking day: rest (sleep) is shown on its own, so it cannot make "Personal" the headline every week.
  const top = cur.byCategory[0];
  if (top && cur.awake > 0) {
    const share = top.ms / cur.awake;
    out.push({ id: 'top', tone: 'note', text: `${name(top.categoryId)} took ${pct(share)} of your ${cur.rest > 0 ? 'waking' : 'tracked'} time (${fmtDuration(top.ms)}).` });
  }

  if (cur.rest >= 3 * HOUR && cur.restDays >= 1) {
    out.push({ id: 'rest', tone: 'note', text: `Rest averaged ${fmtDuration(cur.rest / cur.restDays)} on the ${cur.restDays === 1 ? 'day' : `${cur.restDays} days`} it was tracked.` });
  }

  if (prev && prev.awake >= HOUR) {
    const diff = cur.awake - prev.awake;
    if (Math.abs(diff) >= 45 * MIN && Math.abs(diff) / prev.awake >= 0.15) {
      out.push({ id: 'total', tone: diff > 0 ? 'good' : 'note', text: `${diff > 0 ? 'Up' : 'Down'} ${fmtDuration(Math.abs(diff))} awake time tracked on ${ref} (${fmtDuration(prev.awake)}).` });
    }
    const prevBy = new Map(prev.byCategory.map((c) => [c.categoryId, c.ms]));
    let biggest: { id: ID | null; delta: number } | null = null;
    for (const c of cur.byCategory) {
      const before = prevBy.get(c.categoryId) ?? 0;
      const delta = c.ms - before;
      if (Math.abs(delta) >= 45 * MIN && Math.abs(delta) / Math.max(before, HOUR) >= 0.3 && (!biggest || Math.abs(delta) > Math.abs(biggest.delta))) biggest = { id: c.categoryId, delta };
    }
    for (const c of prev.byCategory) {
      if (cur.byCategory.some((x) => x.categoryId === c.categoryId)) continue;
      if (c.ms >= 90 * MIN && (!biggest || c.ms > Math.abs(biggest.delta))) biggest = { id: c.categoryId, delta: -c.ms };
    }
    if (biggest) out.push({ id: 'shift', tone: biggest.delta > 0 ? 'good' : 'tip', text: `${name(biggest.id)} ${biggest.delta > 0 ? 'rose' : 'fell'} by ${fmtDuration(Math.abs(biggest.delta))} compared with ${ref}.` });
  }

  const shiftH = Math.floor(dayChange() / 60);
  const win = bestWindow(rotateHours(cur.hours, shiftH));
  if (win && win.share >= 0.4) out.push({ id: 'window', tone: 'tip', text: `${pct(win.share)} of your waking time falls between ${hh((win.start + shiftH) % 24)} and ${hh((win.end + shiftH) % 24)}. Protect that window for your most important work.` });

  if (cur.longest && cur.longest.ms >= 90 * MIN) {
    const d = new Date(cur.longest.entry.start).toLocaleDateString([], { weekday: 'long' });
    out.push({ id: 'longest', tone: 'good', text: `Your longest stretch was ${fmtDuration(cur.longest.ms)}${cur.longest.entry.title ? ` on ${cur.longest.entry.title}` : ''} on ${d}.` });
  }

  if (cur.sessions >= 6 && cur.shortSessions / cur.sessions >= 0.4) {
    out.push({ id: 'short', tone: 'tip', text: `${cur.shortSessions} of ${cur.sessions} sessions were under 10 minutes. Batching small tasks into one block tends to save the switching cost.` });
  }

  if (weekly && cur.elapsedDays >= 3) {
    const missed = cur.elapsedDays - cur.trackedDays;
    if (missed === 0 && cur.thinDays >= 2) out.push({ id: 'days', tone: 'note', text: `Every day has something, but ${cur.thinDays} of them hold under 3 hours, so the week reads lower than it was.` });
    else if (missed === 0) out.push({ id: 'days', tone: 'good', text: `You tracked every day so far (${cur.trackedDays} of ${cur.elapsedDays}).` });
    else if (missed >= 2) out.push({ id: 'days', tone: 'note', text: `${plural(missed, 'day')} with nothing tracked. Gaps make the totals read lower than your real week.` });
  }
  return out.slice(0, 5);
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------- goals ---------- */

const matches = (e: Entry, scope: GoalScope): boolean => {
  if (scope.categoryId !== undefined && scope.categoryId !== null && e.categoryId !== scope.categoryId) return false;
  if (scope.tag && !e.tags.includes(scope.tag)) return false;
  if (scope.thread && threadKey(e.title, e.categoryId) !== scope.thread) return false;
  return true;
};

export const hasScope = (s: GoalScope): boolean => !!(s.categoryId || s.tag || s.thread);

export function scopeEntries(entries: Entry[], scope: GoalScope): Entry[] {
  return entries.filter((e) => !e.deleted && e.source !== 'sample' && matches(e, scope));
}

/** Amount reached in a period, in the goal's own unit: hours, sessions or days with any time. */
export function amountIn(entries: Entry[], goal: Goal, from: number, to: number, now: number): number {
  const list = entriesInRange(scopeEntries(entries, goal.scope), from, to, now);
  if (goal.metric === 'hours') return list.reduce((n, e) => n + activeMs(e, now, from, to), 0) / HOUR;
  if (goal.metric === 'sessions') return list.filter((e) => activeMs(e, now, from, to) > 0).length;
  const days = new Set<number>();
  for (const e of list) for (let d = startOfDay(Math.max(e.start, from)); d < Math.min(endOf(e, now), to); d = addDays(d, 1)) if (activeMs(e, now, d, addDays(d, 1)) >= MIN) days.add(d);
  return days.size;
}

export type Pace = 'done' | 'ahead' | 'on-track' | 'behind' | 'not-started';

export interface GoalProgress {
  amount: number;
  target: number;
  fraction: number;
  pace: Pace;
  /** For week goals: whether each of the previous four weeks reached the target, oldest first. */
  history: boolean[];
  label: string;
  remaining: string;
}

export const fmtAmount = (goal: Pick<Goal, 'metric'>, v: number): string =>
  goal.metric === 'hours' ? fmtDuration(v * HOUR) : `${Math.round(v * 10) / 10}`;

const unitName = (m: Goal['metric'], n: number): string => (m === 'hours' ? '' : m === 'sessions' ? (n === 1 ? ' session' : ' sessions') : n === 1 ? ' day' : ' days');

export function timeGoalProgress(goal: Goal, entries: Entry[], now: number): GoalProgress {
  const weekly = goal.period === 'week';
  const from = weekly ? weekStart(now) : startOfDay(now);
  const to = weekly ? addDays(from, 7) : addDays(from, 1);
  const amount = amountIn(entries, goal, from, to, now);
  const target = Math.max(goal.amount, 0.0001);
  const fraction = amount / target;
  // How far through the period we are. For a week this counts whole days, so Monday does not look "behind" at 9am.
  const elapsed = weekly ? Math.min(1, (startOfDay(now) - from) / DAY / 7 + 1 / 7 * ((now - startOfDay(now)) / DAY)) : Math.min(1, (now - from) / DAY);
  let pace: Pace;
  if (fraction >= 1) pace = 'done';
  else if (amount === 0 && elapsed < 0.3) pace = 'not-started';
  else if (fraction >= elapsed + 0.1) pace = 'ahead';
  else if (fraction >= elapsed - 0.15) pace = 'on-track';
  else pace = 'behind';
  const history: boolean[] = [];
  if (weekly) for (let i = 4; i >= 1; i--) {
    const f = addDays(from, -7 * i);
    history.push(amountIn(entries, goal, f, addDays(f, 7), now) >= goal.amount);
  }
  const left = Math.max(0, target - amount);
  return {
    amount, target, fraction: Math.min(1, fraction), pace, history,
    label: `${fmtAmount(goal, amount)} of ${fmtAmount(goal, goal.amount)}${unitName(goal.metric, goal.amount)}`,
    remaining: left <= 0 ? 'Reached' : `${fmtAmount(goal, left)}${unitName(goal.metric, left)} to go`,
  };
}

export interface OutcomeProgress {
  done: number;
  total: number;
  fraction: number;
  spentMs: number;
  budgetFraction: number | null;
  /** Whole days until the due date (negative when overdue), or null without one. */
  daysLeft: number | null;
  next?: string;
}

export function dueDay(due: string | undefined): number | null {
  if (!due) return null;
  const d = new Date(`${due}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function outcomeProgress(goal: Goal, entries: Entry[], now: number): OutcomeProgress {
  const total = goal.milestones.length;
  const done = goal.milestones.filter((m) => m.done).length;
  const from = hasScope(goal.scope) ? goal.createdAt : now;
  const spentMs = hasScope(goal.scope) ? entriesInRange(scopeEntries(entries, goal.scope), startOfDay(from), now + DAY, now).reduce((n, e) => n + activeMs(e, now, startOfDay(from)), 0) : 0;
  const due = dueDay(goal.due);
  return {
    done, total,
    fraction: goal.status === 'done' ? 1 : total ? done / total : 0,
    spentMs,
    budgetFraction: goal.budgetHours ? Math.min(1.5, spentMs / HOUR / goal.budgetHours) : null,
    daysLeft: due === null ? null : Math.round((due - startOfDay(now)) / DAY),
    next: goal.milestones.find((m) => !m.done)?.text,
  };
}

/** Consecutive days, ending today (or yesterday if nothing is tracked yet today), with at least 10 minutes of tracked time. */
export function streak(entries: Entry[], now: number): number {
  const real = entries.filter((e) => !e.deleted && e.source !== 'sample');
  const has = (day: number): boolean => entriesInRange(real, day, addDays(day, 1), now).some((e) => activeMs(e, now, day, addDays(day, 1)) >= 10 * MIN);
  let day = startOfDay(now);
  if (!has(day)) day = addDays(day, -1);
  let n = 0;
  while (n < 400 && has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

/* ---------- a report you can paste anywhere ---------- */

export function reportText(opts: {
  title: string;
  range: string;
  stats: PeriodStats;
  prev: PeriodStats | null;
  categories: Map<ID, Category>;
  finds: Finding[];
  goalLines: string[];
  reflection?: { wentWell: string; change: string };
}): string {
  const { stats, categories } = opts;
  const name = (id: ID | null): string => (id ? categories.get(id)?.name ?? 'Uncategorised' : 'No category');
  const lines: string[] = [`${opts.title} · ${opts.range}`, ''];
  lines.push(`Tracked: ${fmtDuration(stats.total)} over ${plural(stats.sessions, 'session')}${opts.prev && opts.prev.total ? ` (previous: ${fmtDuration(opts.prev.total)})` : ''}`);
  if (stats.rest >= MIN) lines.push(`Awake: ${fmtDuration(stats.awake)} · Rest: ${fmtDuration(stats.rest)}`);
  if (stats.breaks >= MIN) lines.push(`Breaks: ${fmtDuration(stats.breaks)}`);
  if (stats.byCategory.length) {
    lines.push('', stats.rest >= MIN ? 'Where your waking time went' : 'Where it went');
    for (const c of stats.byCategory.slice(0, 8)) lines.push(`- ${name(c.categoryId)}: ${fmtDuration(c.ms)} (${pct(c.ms / Math.max(1, stats.awake))})`);
  }
  if (stats.byWork.length) {
    lines.push('', 'Biggest activities');
    for (const w of stats.byWork.slice(0, 5)) lines.push(`- ${w.title}: ${fmtDuration(w.ms)}`);
  }
  if (opts.goalLines.length) lines.push('', 'Goals', ...opts.goalLines.map((g) => `- ${g}`));
  if (opts.finds.length && opts.finds[0].id !== 'thin') lines.push('', 'What stood out', ...opts.finds.map((f) => `- ${f.text}`));
  if (opts.reflection && (opts.reflection.wentWell || opts.reflection.change)) {
    lines.push('', 'Reflection');
    if (opts.reflection.wentWell) lines.push(`- Went well: ${opts.reflection.wentWell}`);
    if (opts.reflection.change) lines.push(`- To change: ${opts.reflection.change}`);
  }
  return lines.join('\n');
}
