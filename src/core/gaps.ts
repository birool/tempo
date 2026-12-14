import type { Entry, Gap, Prefs } from './types';
import { addDays, atHour, dayChange, endOf, findGaps } from './time';

/** A stable name for a gap, so "leave this unrecorded" can be remembered. */
export const gapKey = (g: Gap): string => `${Math.round(g.start / 60_000)}-${Math.round(g.end / 60_000)}`;

/**
 * The unrecorded periods of a day that are worth mentioning: inside waking hours, between things that were
 * recorded, long enough to matter, and not already set aside. Unrecorded time is not wasted time, so on a past
 * day nothing is suggested before the first entry or after the last.
 */
export function reviewGaps(entries: Entry[], day: number, now: number, prefs: Prefs, setAside: (key: string) => boolean = () => false): Gap[] {
  const dayEnd = addDays(day, 1);
  // With a personal day (it starts when you wake, not at midnight) the whole day is waking time: late nights count.
  const personal = dayChange() > 0;
  const wStart = personal ? day : atHour(day, prefs.dayStartHour);
  const wEnd = personal || prefs.dayEndHour >= 24 ? dayEnd : atHour(day, prefs.dayEndHour);
  const live = entries.filter((e) => !e.deleted && e.start < dayEnd && endOf(e, now) > day);
  if (!live.length) return [];
  const isToday = now >= day && now < dayEnd;
  const to = Math.min(isToday ? now : Math.max(...live.map((e) => endOf(e, now))), wEnd);
  if (to <= wStart) return [];
  return findGaps(live, wStart, to, now, prefs.minGapMinutes * 60_000)
    .map((g) => ({ start: Math.max(g.start, wStart), end: Math.min(g.end, to) }))
    .filter((g) => g.end - g.start >= prefs.minGapMinutes * 60_000 && !setAside(gapKey(g)));
}
