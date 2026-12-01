import type { Entry, ID } from './types';
import { activeMs, addDays, endOf, entriesInRange, startOfDay } from './time';

export interface DayStats {
  /** Active time (breaks excluded) that falls inside the day. */
  total: number;
  breaks: number;
  sessions: number;
  byCategory: { categoryId: ID | null; ms: number }[];
  /** Pairs of entries whose times overlap, with the first one found, so the user can review it. */
  overlaps: { count: number; first?: Entry };
}

export function dayStats(entries: Entry[], day: number, now: number): DayStats {
  const to = addDays(day, 1);
  const list = entriesInRange(entries, day, to, now);
  let total = 0;
  let breaks = 0;
  const cats = new Map<ID | null, number>();
  for (const e of list) {
    const span = Math.min(endOf(e, now), to) - Math.max(e.start, day);
    const active = activeMs(e, now, day, to);
    total += active;
    breaks += Math.max(0, span - active);
    cats.set(e.categoryId, (cats.get(e.categoryId) ?? 0) + active);
  }
  let count = 0;
  let first: Entry | undefined;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (list[j].start >= endOf(list[i], now) - 1000) break;
      count++;
      first ??= list[i];
    }
  }
  return {
    total, breaks, sessions: list.length,
    byCategory: [...cats.entries()].map(([categoryId, ms]) => ({ categoryId, ms })).filter((c) => c.ms > 0).sort((a, b) => b.ms - a.ms),
    overlaps: { count, first },
  };
}

/** Active time per day for the `count` days ending at `endDay` (oldest first). */
export function recentDays(entries: Entry[], endDay: number, count: number, now: number): { day: number; ms: number }[] {
  const out: { day: number; ms: number }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const day = addDays(endDay, -i);
    const to = addDays(day, 1);
    let ms = 0;
    for (const e of entriesInRange(entries, day, to, now)) ms += activeMs(e, now, day, to);
    out.push({ day, ms });
  }
  return out;
}

export const sameDay = (a: number, b: number): boolean => startOfDay(a) === startOfDay(b);
