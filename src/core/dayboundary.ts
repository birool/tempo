import type { Category, Entry } from './types';
import { DAY, MIN, calendarMidnight, endOf } from './time';
import { restChecker } from './activities';

/**
 * Where someone's day naturally changes. Not at midnight if they are up past it: the quiet stretch of the
 * clock (no waking activity tracked) tells where the night is, and a day that starts an hour into it keeps each
 * evening and the sleep after it together. Only a suggestion; the person picks.
 */

const SLOT = 30;
const SLOTS = 48;

export interface DayChangeSuggestion {
  /** Minutes after midnight. */
  minutes: number;
  /** The quiet stretch found, as minutes after midnight (it may wrap past midnight). */
  quietFrom: number;
  quietTo: number;
  /** Days the suggestion is based on. */
  days: number;
}

export function suggestDayChange(entries: Entry[], categories: Category[], now: number, lookbackDays = 28): DayChangeSuggestion | null {
  const isRest = restChecker(categories);
  const since = now - lookbackDays * DAY;
  const real = entries.filter((e) => !e.deleted && !e.inbox && e.source !== 'sample' && e.end !== null && e.start >= since && !isRest(e));
  const days = new Set(real.map((e) => calendarMidnight(e.start)));
  if (days.size < 3) return null;

  // How much of each half hour of the clock had something awake in it, over all those days.
  const covered = new Array<number>(SLOTS).fill(0);
  for (const e of real) {
    const end = endOf(e, now);
    for (let t = e.start; t < end; ) {
      const d = new Date(t);
      const mins = d.getHours() * 60 + d.getMinutes();
      const slot = Math.floor(mins / SLOT);
      const next = Math.min(end, t + ((slot + 1) * SLOT - mins) * MIN - d.getSeconds() * 1000 - d.getMilliseconds());
      covered[slot] += Math.max(1, next - t);
      t = Math.max(next, t + 1);
    }
  }
  const quiet = covered.map((ms) => ms / (days.size * SLOT * MIN) <= 0.12);
  if (quiet.every(Boolean) || !quiet.some(Boolean)) return null;

  // The longest run of quiet slots, wrapping round midnight.
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < SLOTS; i++) {
    if (!quiet[i] || quiet[(i + SLOTS - 1) % SLOTS]) continue;
    let len = 0;
    while (len < SLOTS && quiet[(i + len) % SLOTS]) len++;
    if (len > bestLen) { bestLen = len; bestStart = i; }
  }
  if (bestLen < 6) return null; // under three hours is not a night
  const quietFrom = bestStart * SLOT;
  const quietTo = ((bestStart + bestLen) * SLOT) % (24 * 60);
  const startsBeforeOne = quietFrom >= 22 * 60 || quietFrom <= 60;
  const runCoversMidnight = quietFrom + bestLen * SLOT > 24 * 60 || quietFrom === 0;
  let minutes: number;
  if (runCoversMidnight && startsBeforeOne) minutes = 0; // an ordinary night: midnight already works
  else minutes = Math.min(quietFrom + 60, quietFrom + Math.floor((bestLen * SLOT) / 2));
  minutes = Math.round(minutes / SLOT) * SLOT % (24 * 60);
  if (minutes > 12 * 60) minutes = 0;
  return { minutes, quietFrom, quietTo, days: days.size };
}

/** "06:00" for 360. */
export const clockText = (minutes: number): string => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
