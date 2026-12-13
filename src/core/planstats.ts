import { t } from '../i18n';
// src/core/planstats.ts
import type { Entry, ID, Task } from './types';
import { MIN, activeMs, addDays } from './time';
import { dayKey, spentByTask } from './tasks';

/**
 * How well the plan matched the day. These are the questions that make planning a habit worth keeping:
 * did I do what I said, was I realistic about time, and how much of my time went to things I chose.
 */

export interface Overrun {
  task: Task;
  estimate: number;
  spent: number;
}

export interface PlanStats {
  /** Tasks planned for days in the period that have started. */
  planned: number;
  done: number;
  /** done / planned, or null with nothing planned. */
  rate: number | null;
  /** On finished tasks that had an estimate and tracked time: minutes estimated versus minutes spent. */
  estimated: number;
  spent: number;
  /** spent / estimated (1 means spot on, 1.3 means it took 30% longer). Null with too little to say. */
  accuracy: number | null;
  /** Tracked time, and how much of it was spent on a planned task. */
  tracked: number;
  onPlan: number;
  /** Finished tasks that took clearly longer than planned, worst first. */
  overruns: Overrun[];
  /** Tasks that were pushed to a later day two or more times. */
  slipped: Task[];
}

export function planStats(tasks: Task[], entries: Entry[], from: number, to: number, now: number): PlanStats {
  // A day that has not started cannot have been missed.
  const fromKey = dayKey(from);
  const toKey = dayKey(Math.min(to, addDays(now, 1)));
  const inRange = tasks.filter((tsk) => !tsk.deleted && tsk.day !== null && tsk.day >= fromKey && tsk.day < toKey);
  const done = inRange.filter((tsk) => tsk.done);
  const spentMap = spentByTask(entries, now);

  let estimated = 0;
  let spent = 0;
  const overruns: Overrun[] = [];
  for (const tsk of done) {
    const s = Math.round((spentMap.get(tsk.id) ?? 0) / MIN);
    if (!tsk.estimate || s < 5) continue;
    estimated += tsk.estimate;
    spent += s;
    if (s >= tsk.estimate * 1.25 && s - tsk.estimate >= 10) overruns.push({ task: tsk, estimate: tsk.estimate, spent: s });
  }
  overruns.sort((a, b) => b.spent - b.estimate - (a.spent - a.estimate));

  let tracked = 0;
  let onPlan = 0;
  for (const e of entries) {
    if (e.deleted || e.start < from || e.start >= to) continue;
    const ms = activeMs(e, now);
    tracked += ms;
    if (e.taskId) onPlan += ms;
  }

  const ids = new Set<ID>();
  const slipped = inRange
    .filter((tsk) => (tsk.carried ?? 0) >= 2 && !ids.has(tsk.id) && ids.add(tsk.id))
    .sort((a, b) => (b.carried ?? 0) - (a.carried ?? 0))
    .slice(0, 3);

  return {
    planned: inRange.length,
    done: done.length,
    rate: inRange.length ? done.length / inRange.length : null,
    estimated,
    spent,
    // Needs a few finished, tracked tasks before it is worth a verdict.
    accuracy: estimated >= 30 && spent >= 20 ? spent / estimated : null,
    tracked,
    onPlan,
    overruns: overruns.slice(0, 3),
    slipped,
  };
}

export interface PlanFinding {
  id: string;
  tone: 'good' | 'note' | 'tip';
  text: string;
}

const pct = (n: number): string => `${Math.round(n * 100)}%`;

/** Plain-language observations about the plan, with a nudge where one would help. `ref` names the comparison period. */
export function planFindings(cur: PlanStats, prev: PlanStats | null, ref: string, fmt: (min: number) => string): PlanFinding[] {
  const out: PlanFinding[] = [];
  if (cur.rate !== null && cur.planned >= 3) {
    if (prev?.rate != null && prev.planned >= 3) {
      const d = Math.round((cur.rate - prev.rate) * 100);
      if (Math.abs(d) >= 5) out.push({ id: 'rate', tone: d > 0 ? 'good' : 'tip', text: (d > 0 ? t('You finished {pct} of what you planned, up {abs} points on {ref} ({pct2}).', { pct: pct(cur.rate), abs: Math.abs(d), ref, pct2: pct(prev.rate) }) : t('You finished {pct} of what you planned, down {abs} points on {ref} ({pct2}).', { pct: pct(cur.rate), abs: Math.abs(d), ref, pct2: pct(prev.rate) })) });
    }
    if (cur.rate < 0.5) out.push({ id: 'load', tone: 'tip', text: t('Less than half of what you planned got done. Plan fewer things per day and put the one that matters most first.') });
    else if (cur.rate >= 0.85) out.push({ id: 'steady', tone: 'good', text: t('You are doing nearly all of what you plan. That is a sign your days are realistic.') });
  }
  if (cur.accuracy !== null) {
    const a = cur.accuracy;
    if (a > 1.15) out.push({ id: 'acc', tone: 'tip', text: t('Tasks took {pct} longer than you estimated ({fmt} against {fmt2}). Add about a third to your estimates and the day will fit.', { pct: pct(a - 1), fmt: fmt(cur.spent), fmt2: fmt(cur.estimated) }) });
    else if (a < 0.85) out.push({ id: 'acc', tone: 'note', text: t('Tasks took {pct} less time than you estimated. You have room to plan a little more each day.', { pct: pct(1 - a) }) });
    else out.push({ id: 'acc', tone: 'good', text: t('Your estimates are accurate: {fmt} spent against {fmt2} planned.', { fmt: fmt(cur.spent), fmt2: fmt(cur.estimated) }) });
  }
  if (cur.tracked >= 60 * MIN) {
    const share = cur.onPlan / cur.tracked;
    if (cur.onPlan > 0) out.push({ id: 'share', tone: share >= 0.5 ? 'good' : 'note', text: (t('{pct} of your tracked time went to tasks you planned.', { pct: pct(share) }) + (share < 0.3 ? t(' Start the timer from a task so more of your day counts toward your plan.') : '')) });
  }
  for (const o of cur.overruns.slice(0, 2)) out.push({ id: `over-${o.task.id}`, tone: 'note', text: t('“{title}” took {fmt} against {fmt2} planned.', { title: o.task.title, fmt: fmt(o.spent), fmt2: fmt(o.estimate) }) });
  for (const tsk of cur.slipped.slice(0, 2)) out.push({ id: `slip-${tsk.id}`, tone: 'tip', text: t('“{title}” has slipped {carried} times. Break it into a first small step, or let it go.', { title: tsk.title, carried: tsk.carried }) });
  return out;
}
