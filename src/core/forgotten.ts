import { t } from '../i18n';
import type { Category, Entry } from './types';
import { restChecker, usualFromLibrary } from './activities';
import { HOUR, MIN, endOf, isPaused, startOfDay } from './time';
import { threadKey } from './threads';

/**
 * Is the running timer probably one that was forgotten? A suggestion, never an action: the interface asks, and the
 * user decides. Nothing here changes data.
 */

export interface EndOption {
  at: number;
  label: string;
  why: string;
}

export interface Forgotten {
  entry: Entry;
  /** How long it has been running, breaks included. */
  elapsed: number;
  /** How long this activity usually takes, when there is enough history to say. */
  typical: number | null;
  reason: 'long' | 'overnight' | 'paused';
  options: EndOption[];
}

const finishedMs = (e: Entry): number => (e.end as number) - e.start - e.pauses.reduce((n, p) => n + Math.max(0, (p.end ?? e.end ?? 0) - p.start), 0);

/** The median length of earlier sessions of the same work, or of the same category. Needs at least three. */
export function typicalLength(entries: Entry[], e: Entry): number | null {
  const done = entries.filter((x) => !x.deleted && x.id !== e.id && x.end !== null && x.source !== 'sample' && finishedMs(x) >= 5 * MIN && finishedMs(x) <= 12 * HOUR);
  const same = e.title.trim() ? done.filter((x) => threadKey(x.title, x.categoryId) === threadKey(e.title, e.categoryId)) : [];
  const pool = same.length >= 3 ? same : e.categoryId ? done.filter((x) => x.categoryId === e.categoryId) : [];
  if (pool.length < 3) return null;
  const sorted = pool.map(finishedMs).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** How long is "too long" for this timer to still be a safe guess? Generous: a long session is usually real. */
export function longLimit(typical: number | null): number {
  return typical ? Math.max(typical * 2.5, typical + 45 * MIN, 60 * MIN) : 4 * HOUR;
}

export function detectForgotten(entries: Entry[], running: Entry | undefined, now: number, seenAt: number | null, categories: Category[] = []): Forgotten | null {
  if (!running || running.end !== null) return null;
  const elapsed = now - running.start;
  // What the person has told the library counts when there is not enough history yet.
  const typical = typicalLength(entries, running) ?? usualFromLibrary(categories, running.title);
  const last = running.pauses.at(-1);
  // Sleep is supposed to run all night: it is not "forgotten" at 4 hours, nor because it began yesterday.
  const resting = restChecker(categories)(running);

  let reason: Forgotten['reason'] | null = null;
  if (isPaused(running) && last && now - last.start >= 2 * HOUR) reason = 'paused';
  else if (resting) {
    if (elapsed >= 14 * HOUR) reason = 'long';
  } else if (running.start < startOfDay(now) && elapsed >= 3 * HOUR) reason = 'overnight';
  else if (elapsed >= Math.min(longLimit(typical), 10 * HOUR)) reason = 'long';
  if (!reason) return null;

  const cands: EndOption[] = [];
  if (reason === 'paused' && last) cands.push({ at: last.start, label: t('When you paused'), why: t('You paused it and it never resumed') });
  if (typical) {
    const breaks = running.pauses.reduce((n, p) => n + ((p.end ?? now) - p.start), 0);
    cands.push({ at: running.start + typical + breaks, label: t('After the usual {n} min', { n: Math.round(typical / MIN) }), why: t('How long this usually takes you') });
  }
  if (seenAt !== null && now - seenAt >= 20 * MIN) cands.push({ at: seenAt, label: t('When you last had Tempo open'), why: t('The last time this was on screen') });
  const nextStart = entries
    .filter((x) => !x.deleted && x.id !== running.id && x.start > running.start + 5 * MIN && x.start < now)
    .sort((a, b) => a.start - b.start)[0];
  if (nextStart) cands.push({ at: nextStart.start, label: t('Before your next entry'), why: t('Something else is logged from then') });

  const options: EndOption[] = [];
  for (const c of cands.sort((a, b) => a.at - b.at)) {
    if (c.at <= running.start + MIN || c.at >= endOf(running, now) - 10 * MIN) continue;
    if (options.some((o) => Math.abs(o.at - c.at) < 5 * MIN)) continue;
    options.push(c);
  }
  return { entry: running, elapsed, typical, reason, options: options.slice(0, 3) };
}
