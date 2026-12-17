import { HOUR, MIN, activeMs, addDays, endOf, entriesInRange } from './time';
import type { Entry, ID } from './types';

/**
 * How far a period's numbers can be trusted. Tracked time is only what was recorded: it is never presented as everything
 * the person did, and nothing here estimates what happened in the silence between entries. Pure.
 */

export interface TrackingQuality {
  /** Active time inside the period, on the same basis as `PeriodStats.total`. */
  tracked: number;
  /** Wall-clock time covered by two or more entries at once. Totals add both entries, so this is time counted twice. */
  overlapMs: number;
  overlapPairs: number;
  firstOverlap: { a: Entry; b: Entry } | null;
  /** Waking time with no category. */
  uncategorised: { ms: number; sessions: number };
  /** Entries without a title: counted in categories, but they cannot be told apart as activities. */
  untitled: { ms: number; sessions: number };
  /** Times that are a best guess (reconstructed or suggested). Counted in totals; shown so they can be told apart. */
  estimated: { ms: number; sessions: number };
  /** Timers still running. They count up to now. */
  open: Entry[];
  /** Running timers that have gone on suspiciously long (a forgotten timer), longest first. */
  staleOpen: Entry[];
  /** Days that have passed in the period, on or after the first day anything was ever tracked, with nothing recorded. */
  emptyDays: number[];
  /** Days with a little tracked (under three hours), which makes a day's total read lower than the day was. */
  thinDays: number[];
}

/** A timer running longer than this almost certainly was forgotten. */
export const STALE_TIMER = 12 * HOUR;

/** The shortest overlap worth reporting: a few seconds of slack between consecutive entries is not an overlap. */
const MIN_OVERLAP = MIN;

/** Time covered by at least two entries at once, and how many entries collide with an earlier one. */
export function overlapsIn(list: Entry[], from: number, to: number, now: number): { ms: number; pairs: number; first: { a: Entry; b: Entry } | null } {
  const spans = list
    .map((e) => ({ e, s: Math.max(e.start, from), f: Math.min(endOf(e, now), to) }))
    .filter((x) => x.f > x.s)
    .sort((a, b) => a.s - b.s || a.f - b.f);
  // Sweep over start and end points, keeping the count of entries open at each moment.
  const points: { at: number; d: number }[] = [];
  for (const x of spans) points.push({ at: x.s, d: 1 }, { at: x.f, d: -1 });
  points.sort((a, b) => a.at - b.at || a.d - b.d); // ends before starts at the same instant: touching is not overlapping
  let open = 0;
  let last = 0;
  let ms = 0;
  for (const p of points) {
    if (open >= 2) {
      const len = p.at - last;
      if (len >= MIN_OVERLAP) ms += len;
    }
    open += p.d;
    last = p.at;
  }
  let pairs = 0;
  let first: { a: Entry; b: Entry } | null = null;
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      if (spans[j].s >= spans[i].f) break;
      if (Math.min(spans[i].f, spans[j].f) - spans[j].s < MIN_OVERLAP) continue;
      pairs++;
      first ??= { a: spans[i].e, b: spans[j].e };
    }
  }
  return { ms, pairs, first };
}

export function trackingQuality(
  entries: Entry[],
  from: number,
  to: number,
  now: number,
  opts: { isRest?: (e: Entry) => boolean; /** The first moment anything was ever tracked: days before it are not "missed". */ historyStart?: number } = {},
): TrackingQuality {
  const isRest = opts.isRest ?? (() => false);
  const list = entriesInRange(entries.filter((e) => !e.inbox), from, to, now).filter((e) => activeMs(e, now, from, to) > 0);
  const unc = { ms: 0, sessions: 0 };
  const untitled = { ms: 0, sessions: 0 };
  const estimated = { ms: 0, sessions: 0 };
  const open: Entry[] = [];
  let tracked = 0;
  for (const e of list) {
    const ms = activeMs(e, now, from, to);
    tracked += ms;
    if (e.end === null) open.push(e);
    if (e.certainty === 'estimated') { estimated.ms += ms; estimated.sessions++; }
    if (isRest(e)) continue;
    if (e.categoryId === null) { unc.ms += ms; unc.sessions++; }
    if (!e.title.trim()) { untitled.ms += ms; untitled.sessions++; }
  }
  const stale = open.filter((e) => now - e.start >= STALE_TIMER).sort((a, b) => a.start - b.start);

  const ov = overlapsIn(list, from, to, now);

  const emptyDays: number[] = [];
  const thinDays: number[] = [];
  for (let day = from; day < to; day = addDays(day, 1)) {
    const next = addDays(day, 1);
    if (next > now) break; // today and the future are not missed yet
    if (opts.historyStart !== undefined && next <= opts.historyStart) continue;
    let ms = 0;
    for (const e of list) ms += activeMs(e, now, day, next);
    if (ms < MIN) emptyDays.push(day);
    else if (ms < 3 * HOUR) thinDays.push(day);
  }
  return {
    tracked, overlapMs: ov.ms, overlapPairs: ov.pairs, firstOverlap: ov.first,
    uncategorised: unc, untitled, estimated, open, staleOpen: stale, emptyDays, thinDays,
  };
}

/** The earliest start of any real entry, or null with none. */
export function historyStart(entries: Entry[]): number | null {
  let first = Infinity;
  for (const e of entries) if (!e.deleted && !e.inbox && e.source !== 'sample' && e.start < first) first = e.start;
  return Number.isFinite(first) ? first : null;
}

/** Whether anything about this period's numbers deserves a visible caveat. */
export function hasCaveats(q: TrackingQuality, awake: number): boolean {
  return q.overlapMs >= 10 * MIN || q.staleOpen.length > 0 || q.open.length > 0 || q.emptyDays.length > 0 || (awake >= 2 * HOUR && q.uncategorised.ms / awake >= 0.2) || q.estimated.ms >= 2 * HOUR;
}

export type QualityNoteKind = 'stale' | 'open' | 'overlap' | 'empty' | 'uncategorised' | 'estimated' | 'untitled';

export interface QualityNote {
  kind: QualityNoteKind;
  /** The numbers behind the note, so the interface can word it. */
  n: number;
  ms: number;
  entryId?: ID;
  days?: number[];
}

/** The caveats worth showing, most important first. Open timers are listed only when they are not already stale. */
export function qualityNotes(q: TrackingQuality, awake: number): QualityNote[] {
  const out: QualityNote[] = [];
  if (q.staleOpen.length) out.push({ kind: 'stale', n: q.staleOpen.length, ms: 0, entryId: q.staleOpen[0].id });
  else if (q.open.length) out.push({ kind: 'open', n: q.open.length, ms: 0, entryId: q.open[0].id });
  if (q.overlapMs >= 10 * MIN) out.push({ kind: 'overlap', n: q.overlapPairs, ms: q.overlapMs, entryId: q.firstOverlap?.a.id });
  if (q.emptyDays.length) out.push({ kind: 'empty', n: q.emptyDays.length, ms: 0, days: q.emptyDays });
  if (awake >= 2 * HOUR && q.uncategorised.ms >= HOUR && q.uncategorised.ms / awake >= 0.2) out.push({ kind: 'uncategorised', n: q.uncategorised.sessions, ms: q.uncategorised.ms });
  if (q.estimated.ms >= 2 * HOUR) out.push({ kind: 'estimated', n: q.estimated.sessions, ms: q.estimated.ms });
  return out;
}

/** The days (as day starts) in [from, to) that have at least a minute of tracked time. */
export function trackedDaySet(entries: Entry[], from: number, to: number, now: number): Set<number> {
  const days = new Set<number>();
  for (const e of entriesInRange(entries.filter((x) => !x.inbox), from, to, now)) {
    const last = Math.min(endOf(e, now), to);
    for (let d = addDays(Math.max(e.start, from), 0); d < last; d = addDays(d, 1)) {
      if (activeMs(e, now, d, addDays(d, 1)) >= MIN) days.add(d);
    }
  }
  return days;
}
