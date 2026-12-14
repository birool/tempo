import { locale, t } from '../i18n';
import type { Entry, Prefs } from './types';
import { addDays, atHour, startOfDay } from './time';

/**
 * The Capture Inbox: "went to the pharmacy" saved in a moment and placed in the day later. An inbox item is an
 * entry flagged `inbox`; its start and end hold the rough window it happened in, never a pretended exact time.
 */

export type DayPart = 'earlier' | 'morning' | 'afternoon' | 'evening' | 'unknown';

export const PART_LABEL: Record<DayPart, string> = {
  get earlier() { return t('Earlier today'); },
  get morning() { return t('Morning'); },
  get afternoon() { return t('Afternoon'); },
  get evening() { return t('Evening'); },
  get unknown() { return t('Not sure when'); },
};

const PART_HOURS: Record<'morning' | 'afternoon' | 'evening', [number, number]> = { morning: [6, 12], afternoon: [12, 17], evening: [17, 22] };

/** The window of `day` a part covers. For today it never reaches into the future. */
export function partWindow(part: DayPart, day: number, now: number, prefs: Prefs): { start: number; end: number } {
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);
  const cap = now >= dayStart && now < dayEnd ? now : dayEnd;
  let start: number;
  let end: number;
  if (part === 'earlier') {
    start = atHour(dayStart, prefs.dayStartHour);
    end = cap;
  } else if (part === 'unknown') {
    start = atHour(dayStart, prefs.dayStartHour);
    end = prefs.dayEndHour >= 24 ? dayEnd : atHour(dayStart, prefs.dayEndHour);
  } else {
    const [a, b] = PART_HOURS[part];
    start = atHour(dayStart, a);
    end = atHour(dayStart, b);
  }
  end = Math.min(end, cap);
  if (end <= start) start = Math.max(dayStart, end - 30 * 60_000);
  return { start, end: Math.max(end, start + 60_000) };
}

/** A new inbox entry. Title and category are whatever was typed; nothing about the time is claimed. */
export function makeInboxItem(id: string, input: { title: string; categoryId: string | null; tags: string[] }, win: { start: number; end: number }, now: number): Entry {
  return {
    id, title: input.title.trim().slice(0, 160), categoryId: input.categoryId, tags: input.tags, start: win.start, end: win.end, pauses: [], data: {}, note: '',
    source: 'capture', certainty: 'estimated', inbox: true, createdAt: now, updatedAt: now,
  };
}

/** Does an item's rough window overlap a gap? Items with no real window (the whole day) match any gap that day. */
export const fitsGap = (item: Entry, gap: { start: number; end: number }): boolean => item.start < gap.end && (item.end as number) > gap.start;

const clock = (ts: number): string => new Date(ts).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });

/** "This morning", "Wed afternoon", "sometime that day": how to say when an item happened, honestly. */
export function describeWindow(item: Entry, now: number, prefs: Prefs): string {
  const day = startOfDay(item.start);
  const when = day === startOfDay(now) ? '' : `${new Date(day).toLocaleDateString(locale(), { weekday: 'short' })} `;
  const hours = ((item.end as number) - item.start) / 3_600_000;
  const full = Math.abs(hours - (prefs.dayEndHour - prefs.dayStartHour)) < 0.5;
  if (full) return day === startOfDay(now) ? t('Sometime today') : t('Sometime {day}', { day: when.trim() });
  const h = new Date(item.start).getHours();
  for (const [part, [a, b]] of Object.entries(PART_HOURS)) {
    if (h === a && new Date(item.end as number).getHours() === b) return `${when}${PART_LABEL[part as DayPart]}`;
  }
  return `${when}${clock(item.start)}–${clock(item.end as number)}`.trim();
}

/**
 * Where to propose placing an item: the first stretch of its rough window that nothing else occupies, thirty minutes
 * long at most. A rough window is never turned into one long entry; the user adjusts the times before saving.
 */
export function suggestPlacement(item: Entry, entries: Entry[], now: number): { start: number; end: number } {
  const from = item.start;
  const to = Math.min(item.end as number, now);
  const busy = entries
    .filter((e) => !e.deleted && !e.inbox && e.id !== item.id && e.start < to && (e.end ?? now) > from)
    .map((e) => ({ s: Math.max(e.start, from), t: Math.min(e.end ?? now, to) }))
    .sort((a, b) => a.s - b.s);
  const free: { start: number; end: number }[] = [];
  let cursor = from;
  for (const b of busy) {
    if (b.s - cursor >= 10 * 60_000) free.push({ start: cursor, end: b.s });
    cursor = Math.max(cursor, b.t);
  }
  if (to - cursor >= 10 * 60_000) free.push({ start: cursor, end: to });
  const seg = free.sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const start = seg ? seg.start : from;
  const end = Math.min(seg ? seg.end : to, start + 30 * 60_000);
  return { start, end: Math.max(end, start + 60_000) };
}
