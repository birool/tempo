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
  const inRange = tasks.filter((t) => !t.deleted && t.day !== null && t.day >= fromKey && t.day < toKey);
  const done = inRange.filter((t) => t.done);
  const spentMap = spentByTask(entries, now);

  let estimated = 0;
  let spent = 0;
  const overruns: Overrun[] = [];
  for (const t of done) {
    const s = Math.round((spentMap.get(t.id) ?? 0) / MIN);
    if (!t.estimate || s < 5) continue;
    estimated += t.estimate;
    spent += s;
    if (s >= t.estimate * 1.25 && s - t.estimate >= 10) overruns.push({ task: t, estimate: t.estimate, spent: s });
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
    .filter((t) => (t.carried ?? 0) >= 2 && !ids.has(t.id) && ids.add(t.id))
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
      if (Math.abs(d) >= 5) out.push({ id: 'rate', tone: d > 0 ? 'good' : 'tip', text: `You finished ${pct(cur.rate)} of what you planned, ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} points on ${ref} (${pct(prev.rate)}).` });
    }
    if (cur.rate < 0.5) out.push({ id: 'load', tone: 'tip', text: `Less than half of what you planned got done. Plan fewer things per day and put the one that matters most first.` });
    else if (cur.rate >= 0.85) out.push({ id: 'steady', tone: 'good', text: `You are doing nearly all of what you plan. That is a sign your days are realistic.` });
  }
  if (cur.accuracy !== null) {
    const a = cur.accuracy;
    if (a > 1.15) out.push({ id: 'acc', tone: 'tip', text: `Tasks took ${pct(a - 1)} longer than you estimated (${fmt(cur.spent)} against ${fmt(cur.estimated)}). Add about a third to your estimates and the day will fit.` });
    else if (a < 0.85) out.push({ id: 'acc', tone: 'note', text: `Tasks took ${pct(1 - a)} less time than you estimated. You have room to plan a little more each day.` });
    else out.push({ id: 'acc', tone: 'good', text: `Your estimates are accurate: ${fmt(cur.spent)} spent against ${fmt(cur.estimated)} planned.` });
  }
  if (cur.tracked >= 60 * MIN) {
    const share = cur.onPlan / cur.tracked;
    if (cur.onPlan > 0) out.push({ id: 'share', tone: share >= 0.5 ? 'good' : 'note', text: `${pct(share)} of your tracked time went to tasks you planned.${share < 0.3 ? ' Start the timer from a task so more of your day counts toward your plan.' : ''}` });
  }
  for (const o of cur.overruns.slice(0, 2)) out.push({ id: `over-${o.task.id}`, tone: 'note', text: `“${o.task.title}” took ${fmt(o.spent)} against ${fmt(o.estimate)} planned.` });
  for (const t of cur.slipped.slice(0, 2)) out.push({ id: `slip-${t.id}`, tone: 'tip', text: `“${t.title}” has slipped ${t.carried} times. Break it into a first small step, or let it go.` });
  return out;
}
