import { fold, matchActivity } from './activities';
import { weekStart } from './insights';
import { trackedDaySet } from './quality';
import { threadKey } from './threads';
import { DAY, MIN, activeMs, addDays, entriesInRange, startOfDay } from './time';
import type { Category, Entry, ID } from './types';

/**
 * What the person's history says about one activity: how much, how often, how long a session lasts, when in the day,
 * and whether it is becoming more or less frequent. An activity is the library entry a title matches ("Namz" and
 * "İkindi namazı" are one), else the same title in the same category. A session belongs to the day it started.
 * Every claim carries the count behind it and stays silent without enough evidence. Pure.
 */

export interface ActivityIdentity {
  key: string;
  name: string;
  categoryId: ID | null;
}

/** Evidence needed before a claim is made. Kept in one place so the screens and the tests agree on them. */
export const EVIDENCE = {
  /** Sessions and distinct days before an activity has a "usual time of day". */
  timeOfDaySessions: 5,
  timeOfDayDays: 3,
  timeOfDayShare: 0.6,
  /** Days with anything tracked, out of the 28, before a rise or fall in an activity can be told from not tracking. */
  trendCoverageDays: 10,
  /** Days of the activity (both windows together) before saying it is steady. */
  trendMinDays: 6,
} as const;

export function activityResolver(categories: Category[]): (e: Pick<Entry, 'title' | 'categoryId'>) => ActivityIdentity | null {
  const cache = new Map<string, ActivityIdentity | null>();
  return (e) => {
    const title = e.title.trim();
    if (!fold(title)) return null;
    const ck = `${fold(title)}|${e.categoryId ?? ''}`;
    const hit = cache.get(ck);
    if (hit !== undefined) return hit;
    const m = matchActivity(categories, title);
    const id: ActivityIdentity = m && m.kind !== 'close'
      ? { key: `lib:${m.activity.id}`, name: m.activity.name, categoryId: m.category.id }
      : { key: `t:${threadKey(title, e.categoryId)}`, name: title, categoryId: e.categoryId };
    cache.set(ck, id);
    return id;
  };
}

/* ---------- time of day ---------- */

export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night';
export const DAY_PARTS: DayPart[] = ['morning', 'afternoon', 'evening', 'night'];

/** Clock hours: morning 05–11, afternoon 12–16, evening 17–21, night 22–04. */
export const dayPartOf = (ts: number): DayPart => {
  const h = new Date(ts).getHours();
  return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';
};

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Minutes after the clock hour the sessions start at, for the usual start ("around 07:30"). Night starts after midnight count past 24:00. */
const startMinute = (ts: number): number => {
  const d = new Date(ts);
  const m = d.getHours() * 60 + d.getMinutes();
  return m < 5 * 60 ? m + 24 * 60 : m;
};

export interface UsualTime {
  part: DayPart;
  share: number;
  /** Sessions that started in that part, of all sessions. */
  sessions: number;
  of: number;
  /** Median start in minutes after midnight (may pass 24:00 for night), rounded to a quarter of an hour. */
  around: number;
}

export function usualTime(starts: number[], days: number): UsualTime | null {
  if (starts.length < EVIDENCE.timeOfDaySessions || days < EVIDENCE.timeOfDayDays) return null;
  const counts = new Map<DayPart, number[]>();
  for (const s of starts) {
    const p = dayPartOf(s);
    counts.set(p, [...(counts.get(p) ?? []), s]);
  }
  const [part, inPart] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const share = inPart.length / starts.length;
  if (share < EVIDENCE.timeOfDayShare) return null;
  const around = Math.round(median(inPart.map(startMinute)) / 15) * 15;
  return { part, share, sessions: inPart.length, of: starts.length, around };
}

/** "07:30" for 450; minutes past 24:00 wrap round. */
export const clockOf = (minutes: number): string => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/* ---------- one period ---------- */

export interface ActivityTime extends ActivityIdentity {
  ms: number;
  sessions: number;
  days: number;
  entries: Entry[];
}

/** Time per activity inside a period, rest left out, biggest first. Titles of nothing are not activities and are left out. */
export function activitiesInPeriod(entries: Entry[], from: number, to: number, now: number, resolve: (e: Entry) => ActivityIdentity | null, isRest: (e: Entry) => boolean): ActivityTime[] {
  const map = new Map<string, ActivityTime & { daySet: Set<number> }>();
  for (const e of entriesInRange(entries, from, to, now)) {
    if (isRest(e)) continue;
    const ms = activeMs(e, now, from, to);
    if (ms <= 0) continue;
    const id = resolve(e);
    if (!id) continue;
    const a = map.get(id.key) ?? { ...id, ms: 0, sessions: 0, days: 0, entries: [], daySet: new Set<number>() };
    a.ms += ms;
    a.sessions++;
    a.entries.push(e);
    a.daySet.add(startOfDay(Math.max(e.start, from)));
    map.set(id.key, a);
  }
  return [...map.values()].map(({ daySet, ...a }) => ({ ...a, days: daySet.size })).sort((x, y) => y.ms - x.ms);
}

/* ---------- history ---------- */

export type Trend = 'rising' | 'falling' | 'steady' | 'new' | 'faded' | 'unclear';

export interface WeekPoint {
  from: number;
  ms: number;
  days: number;
  sessions: number;
}

export interface ActivityStats extends ActivityIdentity {
  sessions: number;
  totalMs: number;
  /** Days with at least one session. */
  days: number;
  avgMs: number;
  medianMs: number;
  firstStart: number;
  lastStart: number;
  /** Active days per week over the weeks since it was first seen (at most the history window). */
  daysPerWeek: number;
  usual: UsualTime | null;
  /** The last weeks, oldest first, ending with the current one. */
  weekly: WeekPoint[];
  trend: Trend;
  /** Days with the activity in the last 28 days and in the 28 before. */
  recentDays: number;
  priorDays: number;
  /** Every session in the window, newest first. */
  entries: Entry[];
}

export const HISTORY_WEEKS = 12;

/**
 * Statistics for every activity over the last `HISTORY_WEEKS` weeks. A rise or fall is only reported when enough days
 * were tracked at all in both four-week windows; otherwise it could just be a gap in tracking.
 */
export function activityHistory(entries: Entry[], categories: Category[], now: number, isRest: (e: Entry) => boolean, weeks = HISTORY_WEEKS): Map<string, ActivityStats> {
  const resolve = activityResolver(categories);
  const thisWeek = weekStart(now);
  const from = addDays(thisWeek, -7 * (weeks - 1));
  const recentFrom = addDays(startOfDay(now), -27);
  const priorFrom = addDays(recentFrom, -28);
  const live = entries.filter((e) => !e.deleted && !e.inbox && e.source !== 'sample' && e.start >= from && e.start <= now && !isRest(e) && activeMs(e, now) >= MIN);

  const groups = new Map<string, { id: ActivityIdentity; list: Entry[] }>();
  for (const e of live.sort((a, b) => b.start - a.start)) {
    const id = resolve(e);
    if (!id) continue;
    const g = groups.get(id.key) ?? { id, list: [] };
    g.list.push(e);
    groups.set(id.key, g);
  }

  const coverRecent = trackedDaySet(entries, recentFrom, addDays(startOfDay(now), 1), now).size;
  const coverPrior = trackedDaySet(entries, priorFrom, recentFrom, now).size;

  const out = new Map<string, ActivityStats>();
  for (const [key, { id, list }] of groups) {
    const lengths = list.map((e) => activeMs(e, now));
    const daySet = new Set(list.map((e) => startOfDay(e.start)));
    const firstStart = Math.min(...list.map((e) => e.start));
    const lastStart = list[0].start;
    const spanWeeks = Math.max(1, Math.min(weeks, Math.ceil((thisWeek + 7 * DAY - weekStart(firstStart)) / (7 * DAY))));
    const weekly: WeekPoint[] = [];
    for (let i = 0; i < weeks; i++) {
      const wf = addDays(from, 7 * i);
      const wt = addDays(wf, 7);
      const inWeek = list.filter((e) => e.start >= wf && e.start < wt);
      weekly.push({ from: wf, ms: inWeek.reduce((n, e) => n + activeMs(e, now), 0), days: new Set(inWeek.map((e) => startOfDay(e.start))).size, sessions: inWeek.length });
    }
    const recentDays = new Set(list.filter((e) => e.start >= recentFrom).map((e) => startOfDay(e.start))).size;
    const priorDays = new Set(list.filter((e) => e.start >= priorFrom && e.start < recentFrom).map((e) => startOfDay(e.start))).size;
    out.set(key, {
      ...id,
      sessions: list.length,
      totalMs: lengths.reduce((n, x) => n + x, 0),
      days: daySet.size,
      avgMs: lengths.reduce((n, x) => n + x, 0) / list.length,
      medianMs: median(lengths),
      firstStart, lastStart,
      daysPerWeek: daySet.size / spanWeeks,
      usual: usualTime(list.map((e) => e.start), daySet.size),
      weekly,
      trend: trendOf(recentDays, priorDays, firstStart, lastStart, recentFrom, coverRecent, coverPrior),
      recentDays, priorDays,
      entries: list,
    });
  }
  return out;
}

export function trendOf(recent: number, prior: number, firstStart: number, lastStart: number, recentFrom: number, coverRecent: number, coverPrior: number): Trend {
  // Without enough tracked days in both windows a change in the activity cannot be told from a change in tracking.
  if (coverRecent < EVIDENCE.trendCoverageDays || coverPrior < EVIDENCE.trendCoverageDays) return 'unclear';
  if (prior === 0 && recent >= 3 && firstStart >= recentFrom) return 'new';
  if (prior >= 3 && recent === 0 && lastStart < recentFrom) return 'faded';
  if (recent + prior < EVIDENCE.trendMinDays) return 'unclear';
  if (recent - prior >= 2 && recent >= prior * 1.4) return 'rising';
  if (prior - recent >= 2 && recent <= prior * 0.7) return 'falling';
  return 'steady';
}

/** The activities worth listing in the explorer: enough sessions to say something, most time first. */
export const notable = (m: Map<string, ActivityStats>, minSessions = 2): ActivityStats[] => [...m.values()].filter((a) => a.sessions >= minSessions).sort((a, b) => b.totalMs - a.totalMs);

