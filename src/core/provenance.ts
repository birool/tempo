import { t } from '../i18n';
import type { Entry } from './types';
import { activeMs } from './time';

/**
 * Where an entry's times came from. Four kinds, so the day can always show how much to trust it:
 *  - tracked:   the timer ran while it happened
 *  - corrected: tracked, then its times were changed by hand
 *  - entered:   typed in afterwards (manual, from a gap, from capture)
 *  - estimated: a best guess, whoever made it. Wins over the others because it is the one that matters when reading a day.
 */
export type Provenance = 'tracked' | 'corrected' | 'entered' | 'estimated';

export function provenance(e: Pick<Entry, 'source' | 'certainty' | 'corrected'>): Provenance {
  if (e.certainty === 'estimated') return 'estimated';
  if (e.source === 'timer') return e.corrected ? 'corrected' : 'tracked';
  return 'entered';
}

export const PROVENANCE_TEXT: Record<Provenance, string> = {
  get tracked() { return t('Tracked live by the timer'); },
  get corrected() { return t('Tracked by the timer, then edited by hand'); },
  get entered() { return t('Entered by hand'); },
  get estimated() { return t('Estimated: a best guess'); },
};

/**
 * `next` is an edited version of `prev`. If the times of a timer-tracked entry changed, remember that someone
 * corrected them. Everything else is returned unchanged.
 */
export function markCorrected(prev: Entry | undefined, next: Entry, now: number): Entry {
  if (!prev || prev.source !== 'timer') return next;
  if (prev.start === next.start && prev.end === next.end) return next;
  return { ...next, corrected: now };
}

/** Milliseconds of estimated time inside [from, to], so a day can say how much of its total is a guess. */
export function estimatedMs(entries: Entry[], from: number, to: number, now: number): number {
  let total = 0;
  for (const e of entries) if (!e.deleted && e.certainty === 'estimated') total += activeMs(e, now, from, to);
  return total;
}
