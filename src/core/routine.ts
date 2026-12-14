import { locale, t } from '../i18n';
import { fold } from './activities';

import { HOUR, MIN } from './time';
import type { Entry, FieldData, Gap, ID } from './types';

export interface RoutineItem {
  title: string;
  categoryId: ID | null;
  data: FieldData;
  projectId?: ID;
  start: number;
  end: number;
}

/** What one earlier stretch of time looked like, laid onto a gap that is open today. */
export interface RoutinePlan {
  /** "yesterday", "last Tuesday", "3 days ago" */
  label: string;
  daysAgo: number;
  items: RoutineItem[];
  /** Share of the gap the repeated entries would cover. The rest stays unrecorded. */
  coverage: number;
}

const shift = (ts: number, days: number): number => {
  const d = new Date(ts);
  d.setDate(d.getDate() + days);
  return d.getTime();
};

const labelFor = (daysAgo: number, at: number): string => {
  if (daysAgo === 1) return t('yesterday');
  if (daysAgo % 7 === 0) return daysAgo === 7 ? t('last {day}', { day: new Date(shift(at, -daysAgo)).toLocaleDateString(locale(), { weekday: 'long' }) }) : t('{n} weeks ago', { n: daysAgo / 7 });
  return t('{n} days ago', { n: daysAgo });
};

/**
 * "Same as that morning": the earlier day whose entries best fill this gap, preferring the same weekday and then the
 * most recent. Only confirmed entries count (never earlier estimates), and anything that does not fit is left out,
 * so repeating a routine can leave a hole but never invents one.
 */
export function routineForGap(entries: Entry[], gap: Gap, now: number, lookbackDays = 28): RoutinePlan | null {
  const length = gap.end - gap.start;
  if (length < HOUR / 2 || length > 8 * HOUR) return null;
  const sure = entries.filter((e) => !e.deleted && e.source !== 'sample' && e.end !== null && e.certainty !== 'estimated' && e.source !== 'gap' && fold(e.title) !== '');
  let best: { score: number; plan: RoutinePlan } | null = null;
  for (let n = 1; n <= lookbackDays; n++) {
    const from = shift(gap.start, -n);
    const to = shift(gap.end, -n);
    if (to > now) continue;
    const items: RoutineItem[] = [];
    let covered = 0;
    for (const e of sure) {
      const s = Math.max(e.start, from);
      const f = Math.min(e.end as number, to);
      if (f - s < 10 * MIN) continue;
      items.push({
        title: e.title, categoryId: e.categoryId, data: e.data, ...(e.projectId ? { projectId: e.projectId } : {}),
        start: Math.max(gap.start, shift(s, n)), end: Math.min(gap.end, shift(f, n)),
      });
      covered += f - s;
    }
    items.sort((a, b) => a.start - b.start);
    const coverage = covered / length;
    if (items.length < 2 && coverage < 0.8) continue;
    if (coverage < 0.6 || !items.length) continue;
    const score = coverage + (n % 7 === 0 ? 0.5 : 0) - n * 0.004;
    if (!best || score > best.score) best = { score, plan: { label: labelFor(n, gap.start), daysAgo: n, items, coverage: Math.min(1, coverage) } };
  }
  return best?.plan ?? null;
}
