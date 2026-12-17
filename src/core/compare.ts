import { addDays, dayStartOn, HOUR, MIN, startOfDay } from './time';
import { historyStart } from './quality';
import type { PeriodStats } from './insights';
import { periodStats } from './insights';
import type { Entry, ID } from './types';

/**
 * Comparing a period with the ones before it, fairly. A week still in progress is set against the same stretch of last
 * week, a month against the same number of days of the previous month, and a percentage is only offered when the older
 * figure is big enough to make one meaningful. Pure.
 */

export type Granularity = 'day' | 'week' | 'month';

export interface Range {
  from: number;
  to: number;
}

/** The month containing `ts`, from the day change of its first day to the day change of the next month's first. */
export function monthRange(ts: number): Range {
  const d = new Date(startOfDay(ts));
  return { from: dayStartOn(d.getFullYear(), d.getMonth(), 1), to: dayStartOn(d.getFullYear(), d.getMonth() + 1, 1) };
}

export function weekRangeOf(ts: number): Range {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const from = startOfDay(d.getTime() + 12 * HOUR);
  return { from, to: addDays(from, 7) };
}

export function rangeOf(g: Granularity, ts: number): Range {
  if (g === 'month') return monthRange(ts);
  if (g === 'week') return weekRangeOf(ts);
  const from = startOfDay(ts);
  return { from, to: addDays(from, 1) };
}

/** The period `by` steps away (negative is earlier), whole. */
export function shiftRange(g: Granularity, r: Range, by: number): Range {
  if (g === 'day') return { from: addDays(r.from, by), to: addDays(r.from, by + 1) };
  if (g === 'week') return { from: addDays(r.from, 7 * by), to: addDays(r.from, 7 * by + 7) };
  const d = new Date(r.from);
  return monthRange(dayStartOn(d.getFullYear(), d.getMonth() + by, 15));
}

export const isCurrent = (r: Range, now: number): boolean => now >= r.from && now < r.to;

/** The period before `cur`, cut to the same stretch when `cur` has not finished yet. */
export function alignedPrevious(g: Granularity, cur: Range, now: number): { range: Range; partial: boolean } {
  const prev = shiftRange(g, cur, -1);
  const partial = isCurrent(cur, now);
  if (!partial) return { range: prev, partial: false };
  const span = now - cur.from;
  return { range: { from: prev.from, to: Math.min(prev.from + span, prev.to) }, partial: true };
}

/** Earlier periods of the same kind, newest first. A day looks at the same weekday of earlier weeks. */
export function baselineRanges(g: Granularity, cur: Range, count: number): Range[] {
  const out: Range[] = [];
  for (let i = 1; i <= count; i++) out.push(g === 'day' ? { from: addDays(cur.from, -7 * i), to: addDays(cur.from, -7 * i + 1) } : shiftRange(g, cur, -i));
  return out;
}

/* ---------- differences ---------- */

export interface Delta {
  cur: number;
  prev: number;
  diff: number;
  /** Relative change, or null when the earlier figure is too small for a percentage to mean anything. */
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
}

/** Changes smaller than both of these are noise: ten minutes and a twentieth of what it was. */
const FLAT_MS = 10 * MIN;
const FLAT_SHARE = 0.05;

export function delta(cur: number, prev: number, minBase = 30 * MIN): Delta {
  const diff = cur - prev;
  const flat = Math.abs(diff) < Math.max(FLAT_MS, prev * FLAT_SHARE);
  return { cur, prev, diff, pct: prev >= minBase ? diff / prev : null, direction: flat ? 'flat' : diff > 0 ? 'up' : 'down' };
}

/** "+23%", "−8%", or null when there is no percentage to give. */
export const fmtPct = (d: Delta): string | null => (d.pct === null ? null : `${d.pct > 0 ? '+' : d.pct < 0 ? '−' : ''}${Math.abs(Math.round(d.pct * 100))}%`);

/* ---------- coverage ---------- */

export interface CoverageDifference {
  curDays: number;
  curElapsed: number;
  prevDays: number;
  prevElapsed: number;
}

/**
 * When one period has many more days with anything tracked than the other, a plain total comparison says more about
 * how much was recorded than about how time was spent. Returns the figures behind that, or null when they are alike.
 */
export function coverageDifference(cur: PeriodStats, prev: PeriodStats | null): CoverageDifference | null {
  if (!prev || cur.elapsedDays < 2 || prev.elapsedDays < 2) return null;
  const a = cur.trackedDays / cur.elapsedDays;
  const b = prev.trackedDays / prev.elapsedDays;
  if (Math.abs(a - b) < 0.25) return null;
  return { curDays: cur.trackedDays, curElapsed: cur.elapsedDays, prevDays: prev.trackedDays, prevElapsed: prev.elapsedDays };
}

/** Waking time per day that had anything tracked: comparable between periods with different coverage. */
export const perTrackedDay = (s: PeriodStats): number | null => {
  const days = s.days.filter((d) => d.ms + d.rest >= MIN).length;
  return days ? s.awake / days : null;
};

/* ---------- the person's own average ---------- */

export interface Baseline {
  /** How many earlier periods qualified, out of how many were looked at. */
  used: number;
  asked: number;
  /** Means over the qualifying periods. */
  awake: number;
  sessions: number;
  trackedDays: number;
  byCategory: Map<ID | null, number>;
  periods: PeriodStats[];
}

const MIN_USED: Record<Granularity, number> = { day: 3, week: 3, month: 2 };

/** A period counts toward the average only if it was tracked well enough to represent a normal one. */
function qualifies(g: Granularity, s: PeriodStats, now: number): boolean {
  if (s.to > now) return false;
  if (g === 'day') return s.awake + s.rest >= 30 * MIN;
  if (g === 'week') return s.trackedDays >= 3 && s.awake >= 3 * HOUR;
  return s.trackedDays >= 10 && s.awake >= 10 * HOUR;
}

/**
 * Averages over earlier, adequately tracked periods; null when too few exist to call it "usual". With `span`, each
 * earlier period is cut to its first `span` milliseconds, so a period still in progress meets the same stretch of the
 * usual ones instead of a whole one scaled down.
 */
export function personalBaseline(entries: Entry[], g: Granularity, cur: Range, now: number, isRest: (e: Entry) => boolean, span?: number, count = g === 'month' ? 4 : 6): Baseline | null {
  // A period that began before anything was ever tracked is only partly covered, so it cannot stand for a usual one.
  const first = historyStart(entries);
  const ranges = baselineRanges(g, cur, count).filter((r) => first === null || r.from >= startOfDay(first));
  const full = ranges.map((r) => ({ r, s: periodStats(entries, r.from, r.to, now, isRest) }));
  const good = full.filter((x) => qualifies(g, x.s, now));
  if (good.length < MIN_USED[g]) return null;
  const n = good.length;
  const used = span === undefined ? good.map((x) => x.s) : good.map((x) => periodStats(entries, x.r.from, Math.min(x.r.from + span, x.r.to), now, isRest));
  const byCategory = new Map<ID | null, number>();
  for (const s of used) for (const c of s.byCategory) byCategory.set(c.categoryId, (byCategory.get(c.categoryId) ?? 0) + c.ms / n);
  return {
    used: n, asked: count,
    awake: used.reduce((x, s) => x + s.awake, 0) / n,
    sessions: used.reduce((x, s) => x + s.sessions, 0) / n,
    trackedDays: used.reduce((x, s) => x + s.trackedDays, 0) / n,
    byCategory, periods: good.map((x) => x.s),
  };
}

/* ---------- a ready-made set of comparisons ---------- */

export interface ComparisonRow {
  id: string;
  /** Which earlier period this row is against, for the interface to word. */
  against: 'yesterday' | 'same-weekday' | 'last-week' | 'last-month' | 'usual-week' | 'usual-month';
  /** The earlier figure is cut to the same stretch as the current period. */
  partial: boolean;
  /** How many earlier periods an average is made of (1 for a plain previous period). */
  basis: number;
  d: Delta;
  /** Set when the two periods do not have the same number of tracked days, so the total is not like for like. */
  coverage: CoverageDifference | null;
}

/** The comparisons that apply to a day, week or month, in the order they are most useful. Rows with too little behind them are left out. */
export function comparisonRows(entries: Entry[], g: Granularity, cur: Range, now: number, isRest: (e: Entry) => boolean): { rows: ComparisonRow[]; cur: PeriodStats } {
  const curStats = periodStats(entries, cur.from, cur.to, now, isRest);
  const rows: ComparisonRow[] = [];
  const prev = alignedPrevious(g, cur, now);
  const prevStats = periodStats(entries, prev.range.from, prev.range.to, now, isRest);
  const meaningful = prevStats.awake + prevStats.rest >= HOUR / 2;
  if (meaningful) {
    rows.push({
      id: 'previous',
      against: g === 'day' ? 'yesterday' : g === 'week' ? 'last-week' : 'last-month',
      partial: prev.partial, basis: 1, d: delta(curStats.awake, prevStats.awake),
      coverage: g === 'day' ? null : coverageDifference(curStats, prevStats),
    });
  }
  const partial = isCurrent(cur, now);
  const base = personalBaseline(entries, g, cur, now, isRest, partial ? now - cur.from : undefined);
  if (base) {
    rows.push({
      id: 'usual',
      against: g === 'day' ? 'same-weekday' : g === 'week' ? 'usual-week' : 'usual-month',
      partial, basis: base.used, d: delta(curStats.awake, base.awake),
      coverage: null,
    });
  }
  return { rows, cur: curStats };
}
