import type { Entry } from './types';
import { activeMs } from './time';

/**
 * Contexts and secondary activities, read against the primary activities.
 *
 * The one rule behind all of it: only primary activities are time. A context says where or under what
 * circumstances a stretch happened, and a secondary activity says what else was going on during it. Neither is ever
 * added to a total, so nothing here returns a sum that mixes them with primary time.
 */

const endOf = (e: Entry, now: number): number => e.end ?? now;

/** Milliseconds two spans share. */
export function overlapMs(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/** The context that was active at a moment (the one that started last, if two overlap by mistake). */
export function contextAt(contexts: Entry[], t: number, now: number): Entry | undefined {
  return contexts.filter((c) => c.start <= t && t < endOf(c, now)).sort((a, b) => b.start - a.start)[0];
}

export interface ContextGroup {
  context: Entry;
  /** The part of the context inside the window, which is not itself time. */
  start: number;
  end: number;
  /** Primary activities that happened inside it, with the minutes of each that fall within the context. */
  parts: { entry: Entry; ms: number }[];
  /** How much of the context's span no primary activity covers. */
  uncoveredMs: number;
}

/** Group primary activities under the contexts they happened in, for a window (a day). Contexts only ever group; they never add. */
export function groupByContext(primaries: Entry[], contexts: Entry[], from: number, to: number, now: number): ContextGroup[] {
  const out: ContextGroup[] = [];
  for (const c of contexts) {
    const start = Math.max(c.start, from);
    const end = Math.min(endOf(c, now), to);
    if (end <= start) continue;
    const parts = primaries
      .map((p) => ({ entry: p, ms: overlapMs(p.start, endOf(p, now), start, end) }))
      .filter((x) => x.ms > 0)
      .sort((a, b) => a.entry.start - b.entry.start);
    const covered = parts.reduce((n, x) => n + x.ms, 0);
    out.push({ context: c, start, end, parts, uncoveredMs: Math.max(0, end - start - covered) });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Secondary activities that overlap a span, with the overlap. */
export function secondariesDuring(secondaries: Entry[], start: number, end: number, now: number): { entry: Entry; ms: number }[] {
  return secondaries
    .map((s) => ({ entry: s, ms: overlapMs(s.start, endOf(s, now), start, end) }))
    .filter((x) => x.ms > 0)
    .sort((a, b) => a.entry.start - b.entry.start);
}

/** Time spent on secondary activities inside a window, kept apart from primary time on purpose. */
export function secondaryMs(secondaries: Entry[], from: number, to: number, now: number): number {
  return secondaries.reduce((n, s) => n + overlapMs(s.start, endOf(s, now), from, to), 0);
}

/** Elapsed time in a window: primary activities only (minus their pauses). */
export function primaryMs(primaries: Entry[], from: number, to: number, now: number): number {
  return primaries.reduce((n, p) => {
    const total = overlapMs(p.start, endOf(p, now), from, to);
    if (!total) return n;
    const whole = endOf(p, now) - p.start;
    // Pauses are subtracted in proportion when only part of the entry is inside the window.
    return n + (whole > 0 ? (activeMs(p, now) * total) / whole : 0);
  }, 0);
}

/** A secondary activity should sit inside primary time. Returns the part of it that has no primary activity beside it. */
export function secondaryOutsidePrimaryMs(sec: Entry, primaries: Entry[], now: number): number {
  const s = sec.start;
  const e = endOf(sec, now);
  const covered = primaries.reduce((n, p) => n + overlapMs(p.start, endOf(p, now), s, e), 0);
  return Math.max(0, e - s - covered);
}

/** Context names you have used, most used first, then most recent. */
export function recentContexts(contexts: Entry[], limit = 6): string[] {
  const n = new Map<string, { title: string; count: number; last: number }>();
  for (const c of contexts) {
    const k = c.title.trim().toLowerCase();
    if (!k) continue;
    const prev = n.get(k);
    n.set(k, { title: prev?.title ?? c.title.trim(), count: (prev?.count ?? 0) + 1, last: Math.max(prev?.last ?? 0, c.start) });
  }
  return [...n.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, limit).map((x) => x.title);
}

const weekend = (t: number): boolean => [0, 6].includes(new Date(t).getDay());

/**
 * A context you are probably in, from your own past days: the one that was active at this time of day on at least
 * three earlier days of the same kind (weekday or weekend). It only ever suggests; nothing is started by it, and
 * it says nothing about what you are doing. Returns null when nothing clears the bar or a context is already running.
 */
export function suggestContext(contexts: Entry[], now: number): { title: string; days: number } | null {
  if (contexts.some((c) => c.end === null)) return null;
  const minuteOfDay = (t: number): number => new Date(t).getHours() * 60 + new Date(t).getMinutes();
  const here = minuteOfDay(now);
  const days = new Map<string, Set<string>>();
  const names = new Map<string, string>();
  for (const c of contexts) {
    if (c.end === null || !c.title.trim() || c.start > now - 3_600_000 * 6) continue;
    if (weekend(c.start) !== weekend(now)) continue;
    // Walk the context's own days, so a long one counts on each day it covered this time of day.
    for (let t = c.start; t < c.end; t += 15 * 60_000) {
      if (Math.abs(minuteOfDay(t) - here) <= 30) {
        const k = c.title.trim().toLowerCase();
        names.set(k, names.get(k) ?? c.title.trim());
        days.set(k, (days.get(k) ?? new Set()).add(new Date(t).toDateString()));
      }
    }
  }
  const best = [...days.entries()].map(([k, d]) => ({ k, n: d.size })).sort((a, b) => b.n - a.n)[0];
  return best && best.n >= 3 ? { title: names.get(best.k) as string, days: best.n } : null;
}

/**
 * New start and end for a context or secondary activity that was edited. It stays at least a minute long, ends no
 * later than now, and never overlaps another of its own kind (only one of each can be happening at a time).
 */
export function clampKindSpan(others: Entry[], e: Entry, start: number, end: number, now: number): { start: number; end: number } | null {
  const rest = others.filter((o) => o.id !== e.id && !o.deleted);
  let s = Math.min(start, now - 60_000);
  let t = Math.min(end, now);
  const before = rest.filter((o) => o.start < e.start).sort((a, b) => (b.end ?? now) - (a.end ?? now))[0];
  const after = rest.filter((o) => o.start >= e.start).sort((a, b) => a.start - b.start)[0];
  if (before) s = Math.max(s, before.end ?? now);
  if (after) t = Math.min(t, after.start);
  return t - s >= 60_000 ? { start: s, end: t } : null;
}
