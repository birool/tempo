import type { Entry, ID, Pause } from './types';
import { MIN, endOf } from './time';

/**
 * The rules for editing a day directly on the timeline. Pure functions: the interface shows a live
 * preview from these while dragging, and saves exactly what the preview showed.
 *
 * Principles
 *  - Nothing is ever silently overwritten. A block stops when it meets a neighbour.
 *  - The one exception is a shared edge: when two entries touch (Travel ends 13:10, Reading starts 13:10)
 *    dragging that edge moves both, and the interface says so. That is how a day is normally corrected.
 *  - A move keeps the duration. A resize changes it.
 *  - Nothing ends in the future.
 */

export const SNAP = 5 * MIN;
export const MIN_LENGTH = MIN;
/** Edges closer than this count as touching. */
const TOUCH = 90_000;
/** A block this close to a neighbour's edge jumps onto it, so entries can meet exactly even off the grid. */
const MAGNET = 3 * MIN;

export const snap = (ts: number, step: number = SNAP): number => Math.round(ts / step) * step;
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

export interface Limits {
  /** Latest end among entries wholly before this one, or the lower window bound. */
  lo: number;
  /** Earliest start among entries wholly after this one, or the upper window bound. */
  hi: number;
  before: Entry | null;
  after: Entry | null;
}

/**
 * The free space around an entry. Entries it already overlaps are ignored (the day is already inconsistent
 * there and the user may be in the middle of fixing it); only clear neighbours limit it.
 */
export function limits(entries: Entry[], e: Entry, now: number, window?: { from: number; to: number }): Limits {
  const eEnd = endOf(e, now);
  let lo = window ? Math.min(window.from, e.start) : -Infinity;
  let hi = window ? Math.max(window.to, eEnd) : Infinity;
  hi = Math.min(hi, Math.max(now, eEnd));
  let before: Entry | null = null;
  let after: Entry | null = null;
  for (const o of entries) {
    if (o.id === e.id || o.deleted) continue;
    const oEnd = endOf(o, now);
    if (oEnd <= e.start + TOUCH) {
      if (!before || oEnd > endOf(before, now)) before = o;
    } else if (o.start >= eEnd - TOUCH) {
      if (!after || o.start < after.start) after = o;
    }
  }
  if (before) lo = Math.max(lo, endOf(before, now));
  if (after) hi = Math.min(hi, after.start);
  return { lo, hi, before, after };
}

/** True when `a` ends where `b` starts (within a minute and a half). */
export const touching = (a: Entry, b: Entry): boolean => a.end !== null && Math.abs(a.end - b.start) <= TOUCH;

export interface EditResult {
  /** The entries to save: the edited one first, then any neighbour whose shared edge moved with it. */
  changed: Entry[];
  /** Set when the block stopped against a neighbour: the entry it ran into. */
  stoppedBy: Entry | null;
  /** True when it could not move at all. */
  blocked: boolean;
}

const shiftPauses = (ps: Pause[], by: number): Pause[] => ps.map((p) => ({ start: p.start + by, end: p.end === null ? null : p.end + by }));

/** Move a finished entry to start at `wanted`, keeping its length. Breaks move with it. */
export function moveEntry(entries: Entry[], e: Entry, wanted: number, now: number, opts: { step?: number; window?: { from: number; to: number } } = {}): EditResult {
  if (e.end === null) return { changed: [], stoppedBy: null, blocked: true };
  const len = e.end - e.start;
  const lim = limits(entries, e, now, opts.window);
  let s = snap(wanted, opts.step ?? SNAP);
  if (Math.abs(s - lim.lo) <= MAGNET && lim.lo > -Infinity) s = lim.lo;
  if (Math.abs(s + len - lim.hi) <= MAGNET && lim.hi < Infinity) s = lim.hi - len;
  const min = lim.lo;
  const max = lim.hi - len;
  const out = clamp(s, min, max);
  const stoppedBy = s < min ? lim.before : s > max ? lim.after : null;
  if (out === e.start) return { changed: [], stoppedBy, blocked: !!stoppedBy };
  return { changed: [{ ...e, start: out, end: out + len, pauses: shiftPauses(e.pauses, out - e.start) }], stoppedBy, blocked: false };
}

/** Move the start edge. If an entry touches it, that entry's end moves too. */
export function resizeStart(entries: Entry[], e: Entry, wanted: number, now: number, opts: { step?: number; window?: { from: number; to: number } } = {}): EditResult {
  const lim = limits(entries, e, now, opts.window);
  const firstPause = e.pauses.length ? Math.min(...e.pauses.map((p) => p.start)) : Infinity;
  const latest = Math.min(endOf(e, now) - MIN_LENGTH, firstPause);
  const joint = lim.before && touching(lim.before, e) ? lim.before : null;
  // A touching neighbour gives way down to a minimum length; otherwise the neighbour is a wall.
  const floor = joint ? joint.start + MIN_LENGTH : lim.lo;
  let s = snap(wanted, opts.step ?? SNAP);
  if (!joint && Math.abs(s - lim.lo) <= MAGNET && lim.lo > -Infinity) s = lim.lo;
  const out = clamp(s, floor, latest);
  const stoppedBy = s < floor ? (joint ?? lim.before) : null;
  if (out === e.start) return { changed: [], stoppedBy, blocked: false };
  const changed: Entry[] = [{ ...e, start: out }];
  if (joint && joint.end !== null) changed.push({ ...joint, end: out, pauses: joint.pauses.filter((p) => p.start < out).map((p) => (p.end !== null && p.end > out ? { ...p, end: out } : p)) });
  return { changed, stoppedBy, blocked: false };
}

/** Move the end edge of a finished entry. If an entry touches it, that entry's start moves too. */
export function resizeEnd(entries: Entry[], e: Entry, wanted: number, now: number, opts: { step?: number; window?: { from: number; to: number } } = {}): EditResult {
  if (e.end === null) return { changed: [], stoppedBy: null, blocked: true };
  const lim = limits(entries, e, now, opts.window);
  const lastPause = e.pauses.length ? Math.max(...e.pauses.map((p) => p.end ?? p.start)) : -Infinity;
  const earliest = Math.max(e.start + MIN_LENGTH, lastPause);
  const joint = lim.after && touching(e, lim.after) ? lim.after : null;
  const ceiling = joint ? Math.min(endOf(joint, now) - MIN_LENGTH, Math.max(now, e.end)) : lim.hi;
  let t = snap(wanted, opts.step ?? SNAP);
  if (!joint && Math.abs(t - lim.hi) <= MAGNET && lim.hi < Infinity) t = lim.hi;
  const out = clamp(t, earliest, ceiling);
  const stoppedBy = t > ceiling ? (joint ?? lim.after) : null;
  if (out === e.end) return { changed: [], stoppedBy, blocked: false };
  const changed: Entry[] = [{ ...e, end: out }];
  if (joint) changed.push({ ...joint, start: out, pauses: shiftPausesInside(joint.pauses, out) });
  return { changed, stoppedBy, blocked: false };
}

/** Keep only the breaks that still start after a new start time, trimming one that straddles it. */
function shiftPausesInside(ps: Pause[], newStart: number): Pause[] {
  return ps.filter((p) => p.end === null || p.end > newStart).map((p) => (p.start < newStart ? { ...p, start: newStart } : p));
}

/* ---------- split and merge ---------- */

/**
 * Split an entry in two at `at`. Both halves keep the title, category, tags, project, task and details.
 * Breaks are divided; a break that spans the split is cut in two. A running entry splits into a finished
 * first half and a running second half. Returns null if either half would be shorter than a minute.
 */
export function splitEntry(e: Entry, at: number, newId: ID, now: number): [Entry, Entry] | null {
  const end = endOf(e, now);
  if (at < e.start + MIN_LENGTH || at > end - MIN_LENGTH) return null;
  const firstPauses: Pause[] = [];
  const secondPauses: Pause[] = [];
  for (const p of e.pauses) {
    const pe = p.end ?? Infinity;
    if (pe <= at) firstPauses.push(p);
    else if (p.start >= at) secondPauses.push(p);
    else {
      firstPauses.push({ start: p.start, end: at });
      secondPauses.push({ start: at, end: p.end });
    }
  }
  const first: Entry = { ...e, end: at, pauses: firstPauses, updatedAt: now };
  const second: Entry = { ...e, id: newId, start: at, end: e.end, pauses: secondPauses, createdAt: now, updatedAt: now };
  return [first, second];
}

/** The longest gap that "combine" will absorb, in ms. */
export const MERGE_GAP = 2 * MIN;

/** The entries on either side that could be combined with `e`: finished, touching, and not overlapping. */
export function mergeCandidates(entries: Entry[], e: Entry, now: number): { prev: Entry | null; next: Entry | null } {
  let prev: Entry | null = null;
  let next: Entry | null = null;
  for (const o of entries) {
    if (o.id === e.id || o.deleted) continue;
    if (o.end !== null && o.start < e.start && Math.abs(e.start - o.end) <= MERGE_GAP && (!prev || o.end > (prev.end as number))) prev = o;
    if (e.end !== null && o.start > e.start && Math.abs(o.start - e.end) <= MERGE_GAP && (!next || o.start < next.start)) next = o;
  }
  void now;
  return { prev, next };
}

/** Combine two touching entries (`a` first) into one. The first one's title and category win; blanks are filled from the second. */
export function mergeEntries(a: Entry, b: Entry, now: number): Entry | null {
  if (a.end === null || a.start >= b.start || b.start - a.end > MERGE_GAP) return null;
  const tags = [...new Set([...a.tags, ...b.tags])];
  const note = [a.note, b.note].filter((n) => n && n.trim()).join('\n');
  return {
    ...a,
    title: a.title || b.title,
    categoryId: a.categoryId ?? b.categoryId,
    tags,
    note,
    data: { ...b.data, ...a.data },
    end: b.end,
    pauses: [...a.pauses, ...b.pauses],
    taskId: a.taskId ?? b.taskId,
    projectId: a.projectId ?? b.projectId,
    updatedAt: now,
  };
}
