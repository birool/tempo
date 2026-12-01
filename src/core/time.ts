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
  const t = Math.min(endOf(e, now), to);
  if (t <= s) return 0;
  return Math.max(0, t - s - pauseOverlap(e.pauses, s, t, now));
}

export function breakMs(e: Entry, now: number): number {
  const s = e.start;
  const t = endOf(e, now);
  return t > s ? pauseOverlap(e.pauses, s, t, now) : 0;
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

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Start of the day `offset` days from the day containing `ts`. DST-safe. */
export function addDays(ts: number, offset: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() + offset);
  return d.getTime();
}

export function atHour(dayStart: number, hour: number): number {
  const d = new Date(dayStart);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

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
  if (ms < 1000) return '0m';
  if (ms < MIN) return '<1m';
  const m = Math.round(ms / MIN);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${m}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export const fmtTime = (ts: number): string =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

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
  const d = new Date(startOfDay(ts));
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dayLabel(dayStart: number, now: number): string {
  const diff = Math.round((startOfDay(now) - dayStart) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff === -1) return 'Tomorrow';
  return new Date(dayStart).toLocaleDateString([], { weekday: 'long' });
}

/** How long ago, in words: "earlier today", "yesterday", "Monday", "Nov 3". */
export function fmtWhen(ts: number, now: number): string {
  const diff = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  if (diff <= 0) return now - ts < 2 * MIN ? 'just now' : 'earlier today';
  if (diff === 1) return 'yesterday';
  if (diff < 7) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const fmtDayLong = (dayStart: number): string =>
  new Date(dayStart).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
