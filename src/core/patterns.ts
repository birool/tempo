import { DAY_PARTS, type ActivityIdentity, type DayPart } from './activityintel';
import type { PeriodStats } from './insights';
import { trackedDaySet } from './quality';
import { HOUR, MIN, activeMs, addDays, endOf, entriesInRange, startOfDay } from './time';
import type { Entry, ID } from './types';

/**
 * Recurring behaviour found in the person's own history: when things happen, how weekdays differ from weekends, what
 * follows what, and how the day's balance is shifting. Each detector returns its figures and its evidence counts, and
 * returns nothing when the history is too thin to say. No wording lives here. Pure.
 */

const real = (e: Entry): boolean => !e.deleted && !e.inbox && e.source !== 'sample';

/* ---------- weekdays and weekends ---------- */

export interface WeekdayContrast {
  categoryId: ID | null;
  /** Mean active time per tracked weekday and per tracked weekend day. */
  weekdayAvg: number;
  weekendAvg: number;
  weekdayDays: number;
  weekendDays: number;
}

export const WEEKEND_EVIDENCE = { weekdayDays: 8, weekendDays: 3, minAvg: 45 * MIN, ratio: 2 } as const;

const isWeekend = (day: number): boolean => {
  const d = new Date(day).getDay();
  return d === 0 || d === 6;
};

/**
 * Categories that clearly differ between tracked weekdays and tracked weekend days. Untracked days are not zeros: a day
 * with nothing recorded is left out of both averages. Needs about two months of data to say anything.
 */
export function weekdayContrasts(entries: Entry[], from: number, to: number, now: number, isRest: (e: Entry) => boolean): WeekdayContrast[] {
  const list = entriesInRange(entries.filter(real), from, to, now).filter((e) => !isRest(e));
  const tracked = trackedDaySet(list, from, to, now);
  const wd = [...tracked].filter((d) => !isWeekend(d));
  const we = [...tracked].filter(isWeekend);
  if (wd.length < WEEKEND_EVIDENCE.weekdayDays || we.length < WEEKEND_EVIDENCE.weekendDays) return [];
  const sums = new Map<ID | null, { wd: number; we: number }>();
  for (const e of list) {
    for (let d = startOfDay(Math.max(e.start, from)); d < Math.min(endOf(e, now), to); d = addDays(d, 1)) {
      if (!tracked.has(d)) continue;
      const ms = activeMs(e, now, d, addDays(d, 1));
      if (ms <= 0) continue;
      const s = sums.get(e.categoryId) ?? { wd: 0, we: 0 };
      if (isWeekend(d)) s.we += ms; else s.wd += ms;
      sums.set(e.categoryId, s);
    }
  }
  const out: WeekdayContrast[] = [];
  for (const [categoryId, s] of sums) {
    const weekdayAvg = s.wd / wd.length;
    const weekendAvg = s.we / we.length;
    const hi = Math.max(weekdayAvg, weekendAvg);
    const lo = Math.min(weekdayAvg, weekendAvg);
    if (hi < WEEKEND_EVIDENCE.minAvg) continue;
    if (lo > 0 && hi / lo < WEEKEND_EVIDENCE.ratio) continue;
    out.push({ categoryId, weekdayAvg, weekendAvg, weekdayDays: wd.length, weekendDays: we.length });
  }
  return out.sort((a, b) => Math.abs(b.weekdayAvg - b.weekendAvg) - Math.abs(a.weekdayAvg - a.weekendAvg));
}

/* ---------- morning, afternoon, evening ---------- */

export type DayPartShares = Record<DayPart, number>;

const PART_HOURS: Record<DayPart, number[]> = {
  morning: [5, 6, 7, 8, 9, 10, 11],
  afternoon: [12, 13, 14, 15, 16],
  evening: [17, 18, 19, 20, 21],
  night: [22, 23, 0, 1, 2, 3, 4],
};

/** How the waking time of a period is divided between the parts of the day (shares add up to one), or null with under an hour. */
export function dayPartShares(hours: number[]): DayPartShares | null {
  const total = hours.reduce((n, v) => n + v, 0);
  if (total < HOUR) return null;
  const share = (p: DayPart): number => PART_HOURS[p].reduce((n, h) => n + hours[h], 0) / total;
  return { morning: share('morning'), afternoon: share('afternoon'), evening: share('evening'), night: share('night') };
}

export interface DayPartShift {
  part: DayPart;
  /** Current and usual share of waking time, and the change in time over a comparable stretch. */
  cur: number;
  usual: number;
  curMs: number;
  usualMs: number;
  /** Earlier periods behind the usual figure. */
  basis: number;
}

export const DAYPART_EVIDENCE = { awake: 5 * HOUR, baselinePeriods: 3, shareShift: 0.12, minChange: HOUR } as const;

/** The part of the day whose share changed most against earlier periods, if the change is big enough to matter. */
export function dayPartShift(cur: PeriodStats, earlier: PeriodStats[]): DayPartShift | null {
  if (cur.awake < DAYPART_EVIDENCE.awake) return null;
  const base = earlier.filter((s) => s.awake >= DAYPART_EVIDENCE.awake);
  if (base.length < DAYPART_EVIDENCE.baselinePeriods) return null;
  const now = dayPartShares(cur.hours);
  if (!now) return null;
  const was: DayPartShares = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  const wasMs: DayPartShares = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  for (const s of base) {
    const sh = dayPartShares(s.hours);
    if (!sh) continue;
    for (const p of DAY_PARTS) { was[p] += sh[p] / base.length; wasMs[p] += (PART_HOURS[p].reduce((n, h) => n + s.hours[h], 0)) / base.length; }
  }
  let best: DayPartShift | null = null;
  for (const p of DAY_PARTS) {
    const curMs = PART_HOURS[p].reduce((n, h) => n + cur.hours[h], 0);
    const shift = now[p] - was[p];
    if (Math.abs(shift) < DAYPART_EVIDENCE.shareShift || Math.abs(curMs - wasMs[p]) < DAYPART_EVIDENCE.minChange) continue;
    if (!best || Math.abs(shift) > Math.abs(best.cur - best.usual)) best = { part: p, cur: now[p], usual: was[p], curMs, usualMs: wasMs[p], basis: base.length };
  }
  return best;
}

/* ---------- what follows what ---------- */

export interface Sequence {
  a: ActivityIdentity;
  b: ActivityIdentity;
  /** Times B followed A within the allowed gap, out of all of A's sessions. */
  count: number;
  of: number;
  days: number;
  /** Median gap between the end of A and the start of B, in minutes. */
  gapMin: number;
}

export const SEQUENCE_EVIDENCE = { count: 4, days: 3, share: 0.6, maxGap: 30 * MIN } as const;

/** Pairs of activities where one usually follows the other straight away. Entries must be resolved to activities by the caller. */
export function sequences(entries: Entry[], from: number, to: number, now: number, resolve: (e: Entry) => ActivityIdentity | null, isRest: (e: Entry) => boolean): Sequence[] {
  const list = entriesInRange(entries.filter(real), from, to, now).filter((e) => !isRest(e) && e.end !== null && activeMs(e, now) >= 5 * MIN);
  const totals = new Map<string, number>();
  const pairs = new Map<string, { a: ActivityIdentity; b: ActivityIdentity; gaps: number[]; days: Set<number> }>();
  const ids = list.map(resolve);
  ids.forEach((id) => id && totals.set(id.key, (totals.get(id.key) ?? 0) + 1));
  for (let i = 0; i + 1 < list.length; i++) {
    const a = ids[i];
    const b = ids[i + 1];
    if (!a || !b || a.key === b.key) continue;
    const gap = list[i + 1].start - (list[i].end as number);
    if (gap < -5 * MIN || gap > SEQUENCE_EVIDENCE.maxGap) continue;
    const k = `${a.key}>${b.key}`;
    const p = pairs.get(k) ?? { a, b, gaps: [], days: new Set<number>() };
    p.gaps.push(gap);
    p.days.add(startOfDay(list[i].start));
    pairs.set(k, p);
  }
  const out: Sequence[] = [];
  for (const p of pairs.values()) {
    const of = totals.get(p.a.key) ?? 0;
    if (p.gaps.length < SEQUENCE_EVIDENCE.count || p.days.size < SEQUENCE_EVIDENCE.days || p.gaps.length / of < SEQUENCE_EVIDENCE.share) continue;
    const gaps = [...p.gaps].sort((x, y) => x - y);
    out.push({ a: p.a, b: p.b, count: p.gaps.length, of, days: p.days.size, gapMin: Math.max(0, Math.round(gaps[Math.floor(gaps.length / 2)] / MIN)) });
  }
  return out.sort((x, y) => y.count - x.count);
}

/* ---------- when long, uninterrupted work happens ---------- */

export interface FocusWindow {
  /** Clock hours, `end` exclusive. */
  start: number;
  end: number;
  /** Long sessions that started in the window, out of all long sessions, and on how many days. */
  blocks: number;
  of: number;
  days: number;
  share: number;
}

export const FOCUS_EVIDENCE = { blockMin: 45 * MIN, blocks: 8, days: 5, share: 0.5 } as const;

/** The three clock hours in which most of the person's long sessions start. Long means 45 minutes or more, rest excluded. */
export function focusWindow(entries: Entry[], from: number, to: number, now: number, isRest: (e: Entry) => boolean): FocusWindow | null {
  const long = entriesInRange(entries.filter(real), from, to, now).filter((e) => !isRest(e) && e.end !== null && activeMs(e, now) >= FOCUS_EVIDENCE.blockMin);
  const days = new Set(long.map((e) => startOfDay(e.start)));
  if (long.length < FOCUS_EVIDENCE.blocks || days.size < FOCUS_EVIDENCE.days) return null;
  const byHour = new Array<number>(24).fill(0);
  for (const e of long) byHour[new Date(e.start).getHours()]++;
  // The busiest three hours; of equal ones, the window with its busiest hour in the middle.
  let best = -1;
  let mid = -1;
  let at = 0;
  for (let h = 0; h < 22; h++) {
    const s = byHour[h] + byHour[h + 1] + byHour[h + 2];
    if (s > best || (s === best && byHour[h + 1] > mid)) { best = s; mid = byHour[h + 1]; at = h; }
  }
  const inWindow = long.filter((e) => { const h = new Date(e.start).getHours(); return h >= at && h < at + 3; });
  const share = best / long.length;
  if (share < FOCUS_EVIDENCE.share) return null;
  return { start: at, end: at + 3, blocks: best, of: long.length, days: new Set(inWindow.map((e) => startOfDay(e.start))).size, share };
}

/* ---------- recurring quiet stretches ---------- */

export interface QuietStretch {
  /** Clock hours, `end` exclusive. */
  start: number;
  end: number;
  /** Tracked days on which nothing at all was recorded in the stretch, out of the tracked days looked at. */
  empty: number;
  of: number;
}

export const QUIET_EVIDENCE = { days: 14, share: 0.75, hours: 1 } as const;

/**
 * Hours inside the person's usual waking span in which nothing is recorded on most tracked days. This is silence, not
 * proof of free time: the time may be spent on things that are not tracked. The caller says so.
 */
export function quietStretch(entries: Entry[], from: number, to: number, now: number, isRest: (e: Entry) => boolean, weekdaysOnly = true): QuietStretch | null {
  const list = entriesInRange(entries.filter(real), from, to, now).filter((e) => !isRest(e));
  const tracked = [...trackedDaySet(list, from, to, now)].filter((d) => !weekdaysOnly || !isWeekend(d)).filter((d) => d + 24 * HOUR <= now);
  if (tracked.length < QUIET_EVIDENCE.days) return null;
  // The usual waking span: the hours in which at least a third of tracked days have something.
  const busy = new Array<number>(24).fill(0);
  const seenByDay: boolean[][] = [];
  for (const day of tracked) {
    const seen = new Array<boolean>(24).fill(false);
    for (const e of list) {
      for (let t = Math.max(e.start, day); t < Math.min(endOf(e, now), day + 24 * HOUR); ) {
        const d = new Date(t);
        seen[d.getHours()] = true;
        t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      }
    }
    seen.forEach((v, h) => { if (v) busy[h]++; });
    seenByDay.push(seen);
  }
  const span = busy.map((n) => n / tracked.length >= 1 / 3);
  const first = span.indexOf(true);
  const last = span.lastIndexOf(true);
  if (first < 0 || last - first < 6) return null;
  let best: QuietStretch | null = null;
  let h = first;
  while (h <= last) {
    if (busy[h] / tracked.length <= 1 - QUIET_EVIDENCE.share) {
      let e = h;
      while (e + 1 <= last && busy[e + 1] / tracked.length <= 1 - QUIET_EVIDENCE.share) e++;
      const len = e - h + 1;
      if (len >= QUIET_EVIDENCE.hours && (!best || len > best.end - best.start)) best = { start: h, end: e + 1, empty: seenByDay.filter((seen) => !seen.slice(h, e + 1).some(Boolean)).length, of: tracked.length };
      h = e + 1;
    } else h++;
  }
  return best;
}

