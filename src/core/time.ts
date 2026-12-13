import { locale, t } from '../i18n';
import type { Entry, Gap, Pause } from './types';

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/* ---------- running state ---------- */

export const isRunning = (e: Entry): boolean => e.end === null;

export const isPaused = (e: Entry): boolean => {
  const last = e.pauses.at(-1);
  return e.end === null && !!last && last.end === null;
};

/** The effective end of an entry at `now` (a running entry ends "now"). */
export const endOf = (e: Entry, now: number): number => e.end ?? now;

/** Sum of pause time inside [from, to], pauses clipped to the window. */
function pauseOverlap(pauses: Pause[], from: number, to: number, now: number): number {
  let total = 0;
  for (const p of pauses) {
    const ps = Math.max(p.start, from);
    const pe = Math.min(p.end ?? now, to);
    if (pe > ps) total += pe - ps;
  }
  return total;
}

/**
 * Active (non-paused) milliseconds of an entry inside an optional window.
 * Always computed from timestamps, never from a ticking counter, so reloads,
 * sleep and background tabs cannot make it drift.
 */
export function activeMs(e: Entry, now: number, from = -Infinity, to = Infinity): number {
  const s = Math.max(e.start, from);
  const tsk = Math.min(endOf(e, now), to);
  if (tsk <= s) return 0;
  return Math.max(0, tsk - s - pauseOverlap(e.pauses, s, tsk, now));
}

export function breakMs(e: Entry, now: number): number {
  const s = e.start;
  const tsk = endOf(e, now);
  return tsk > s ? pauseOverlap(e.pauses, s, tsk, now) : 0;
}

/* ---------- state transitions (pure) ---------- */

export function pauseEntry(e: Entry, now: number): Entry {
  if (!isRunning(e) || isPaused(e)) return e;
  return { ...e, pauses: [...e.pauses, { start: now, end: null }], updatedAt: now };
}

export function resumeEntry(e: Entry, now: number): Entry {
  if (!isPaused(e)) return e;
  const pauses = e.pauses.map((p, i) => (i === e.pauses.length - 1 ? { ...p, end: now } : p));
  return { ...e, pauses, updatedAt: now };
}

/** Stop an entry at `at` (default now). Closes any open pause at the same instant. */
export function stopEntry(e: Entry, at: number): Entry {
  if (!isRunning(e)) return e;
  const end = Math.max(at, e.start);
  const pauses = e.pauses
    .filter((p) => p.start < end)
    .map((p) => (p.end === null || p.end > end ? { ...p, end } : p));
  return { ...e, end, pauses, updatedAt: Date.now() };
}

/* ---------- overlaps and gaps ---------- */

export interface Overlap {
  entry: Entry;
  ms: number;
}

/** Entries (other than `candidate` itself) whose time range intersects the candidate's. */
export function findOverlaps(entries: Entry[], candidate: Pick<Entry, 'id' | 'start' | 'end'>, now: number): Overlap[] {
  const cs = candidate.start;
  const ce = candidate.end ?? now;
  const out: Overlap[] = [];
  for (const e of entries) {
    if (e.id === candidate.id || e.deleted) continue;
    const ms = Math.min(ce, endOf(e, now)) - Math.max(cs, e.start);
    if (ms > 1000) out.push({ entry: e, ms });
  }
  return out.sort((a, b) => a.entry.start - b.entry.start);
}

/**
 * Trim overlapping neighbours so they no longer collide with the candidate.
 * An entry that is completely covered is left untouched (the caller warns).
 */
export function trimNeighbours(overlaps: Overlap[], cand: { start: number; end: number }): Entry[] {
  const changed: Entry[] = [];
  for (const { entry: e } of overlaps) {
    if (e.end === null) continue;
    const startsInside = e.start >= cand.start;
    const endsInside = e.end <= cand.end;
    if (startsInside && endsInside) continue; // fully covered
    if (startsInside) changed.push({ ...e, start: cand.end, updatedAt: Date.now() });
    else if (endsInside) changed.push({ ...e, end: cand.start, updatedAt: Date.now() });
    // an entry that fully contains the candidate is kept whole
  }
  return changed;
}

/**
 * Untracked gaps inside [windowStart, windowEnd], between tracked entries.
 * Pauses count as tracked (they are breaks the user already knows about).
 */
export function findGaps(entries: Entry[], windowStart: number, windowEnd: number, now: number, minMs: number): Gap[] {
  const spans = entries
    .filter((e) => !e.deleted)
    .map((e) => ({ s: Math.max(e.start, windowStart), t: Math.min(endOf(e, now), windowEnd) }))
    .filter((x) => x.t > x.s)
    .sort((a, b) => a.s - b.s);
  if (!spans.length) return [];
  const gaps: Gap[] = [];
  let cursor = spans[0].s;
  for (const sp of spans) {
    if (sp.s - cursor >= minMs) gaps.push({ start: cursor, end: sp.s });
    cursor = Math.max(cursor, sp.t);
  }
  const trailingEnd = Math.min(windowEnd, now);
  if (trailingEnd - cursor >= minMs) gaps.push({ start: cursor, end: trailingEnd });
  return gaps;
}

/* ---------- days ---------- */

/**
 * Where a day begins. Most people's day does not change at midnight: someone who goes to bed at 3am is still in
 * "yesterday" at 1am. The day change is a number of minutes after local midnight (0 = midnight). It is a setting
 * (`Prefs.dayChange`) applied once when the data loads or the setting changes; every day-based calculation then
 * follows it, while storage (weeks, months) keeps using the calendar.
 */
let DAY_CHANGE = 0;
export const MAX_DAY_CHANGE = 12 * 60;

export function setDayChange(minutes: number | undefined): void {
  const m = Number.isFinite(minutes) ? Math.round(minutes as number) : 0;
  DAY_CHANGE = Math.min(Math.max(m, 0), MAX_DAY_CHANGE);
}

export const dayChange = (): number => DAY_CHANGE;

/** Real local midnight of the calendar day containing `ts`. Used for storage buckets, never for "the day". */
export function calendarMidnight(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The start of the personal day containing `ts`: the latest day change at or before it. */
export function startOfDay(ts: number): number {
  const d = new Date(ts);
  if (d.getHours() * 60 + d.getMinutes() < DAY_CHANGE) d.setDate(d.getDate() - 1);
  d.setHours(Math.floor(DAY_CHANGE / 60), DAY_CHANGE % 60, 0, 0);
  return d.getTime();
}

/** The start of the personal day that begins on a calendar date (month is 0-based). Built from parts, so daylight saving never shifts it. */
export const dayStartOn = (y: number, month: number, date: number): number => new Date(y, month, date, Math.floor(DAY_CHANGE / 60), DAY_CHANGE % 60).getTime();

/** Start of the day `offset` days from the day containing `ts`. DST-safe. */
export function addDays(ts: number, offset: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() + offset);
  return d.getTime();
}

/** The moment the wall clock reads `hour`:00 during the day that starts at `dayStart` (so 02:00 belongs to the end of a day that starts at 05:00). */
export function atHour(dayStart: number, hour: number): number {
  const d = new Date(dayStart);
  d.setHours(hour, 0, 0, 0);
  if (hour * 60 < DAY_CHANGE) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** `hours` whole hours after a day start, by the wall clock (a day start plus 24 is the next day start). */
export function hoursAfter(dayStart: number, hours: number): number {
  const d = new Date(dayStart);
  d.setHours(d.getHours() + hours);
  return d.getTime();
}

/** The wall-clock label of the hour that is `hours` after the day change, e.g. 3 → "08:00" when the day starts at 05:00. */
export const clockHourAfterChange = (hours: number): number => (Math.floor(DAY_CHANGE / 60) + hours) % 24;

export function entriesInRange(entries: Entry[], from: number, to: number, now: number): Entry[] {
  return entries
    .filter((e) => !e.deleted && e.start < to && endOf(e, now) > from)
    .sort((a, b) => a.start - b.start);
}

/* ---------- formatting ---------- */

const pad = (n: number) => String(n).padStart(2, '0');

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

export function fmtDuration(ms: number): string {
  if (ms < 1000) return t('0m');
  if (ms < MIN) return t('<1m');
  const m = Math.round(ms / MIN);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return t('{m}m', { m });
  return r ? t('{h}h {m}m', { h, m: r }) : t('{h}h', { h });
}

export const fmtTime = (ts: number): string =>
  new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

export function toLocalInput(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): number {
  return new Date(v).getTime();
}

/**
 * Parse a minute-precision input field. While the text still shows the original instant,
 * the original timestamp (with its seconds) is kept, so an entry shorter than a minute
 * stays editable and untouched times are never silently rounded.
 */
export function parseInputKeeping(original: number | null, text: string): number {
  if (original !== null && text === toLocalInput(original)) return original;
  return fromLocalInput(text);
}

export function monthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** Storage bucket: the Monday of the entry's week, as YYYY-MM-DD (keeps each cloud document small). */
export function weekKey(ts: number): string {
  const d = new Date(calendarMidnight(ts));
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dayLabel(dayStart: number, now: number): string {
  const diff = Math.round((startOfDay(now) - dayStart) / DAY);
  if (diff === 0) return t('Today');
  if (diff === 1) return t('Yesterday');
  if (diff === -1) return t('Tomorrow');
  return new Date(dayStart).toLocaleDateString(locale(), { weekday: 'long' });
}

/** How long ago, in words: "earlier today", "yesterday", "Monday", "Nov 3". */
export function fmtWhen(ts: number, now: number): string {
  const diff = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  if (diff <= 0) return now - ts < 2 * MIN ? t('just now') : t('earlier today');
  if (diff === 1) return t('yesterday');
  if (diff < 7) return new Date(ts).toLocaleDateString(locale(), { weekday: 'long' });
  return new Date(ts).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
}

export const fmtDayLong = (dayStart: number): string =>
  new Date(dayStart).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
