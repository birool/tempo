import type { ActivityStats } from './activityintel';
import { amountIn, hasScope, outcomeProgress, scopeEntries, weekStart } from './insights';
import { trackedDaySet } from './quality';
import { projectStats, timeByProject, type ProjectStats } from './projects';
import { dayKey } from './tasks';
import { DAY, MIN, activeMs, addDays, startOfDay } from './time';
import type { Entry, Goal, Project, Task } from './types';

/**
 * Two different things, kept apart on purpose.
 *  - Rhythms are detected: an activity that keeps coming back, found in the history. Nobody created them.
 *  - Goals and projects are stated: the person set them up, and these functions only measure how attention has matched.
 * Nothing here invents a habit, a target or a deadline. Pure.
 */

/* ---------- detected rhythms ---------- */

export type RhythmStatus = 'steady' | 'building' | 'interrupted' | 'slipping';

export interface Rhythm {
  stat: ActivityStats;
  status: RhythmStatus;
  /** Active days per week in the last four weeks and the four before. */
  recentPerWeek: number;
  priorPerWeek: number;
  /** Of the last eight weeks, how many had at least one session. */
  weeksActive: number;
  daysSinceLast: number;
}

export const RHYTHM_EVIDENCE = { days: 6, sessions: 6, weeksActive: 4, interruptedAfter: 10, trackedRecent: 5 } as const;

/**
 * Activities that recur often enough to count as a routine. `recentTracked` is how many of the last ten days have
 * anything tracked: an interruption is only reported when the days were being tracked, not when tracking stopped.
 */
export function detectRhythms(stats: Map<string, ActivityStats>, now: number, recentTracked: number): Rhythm[] {
  const out: Rhythm[] = [];
  for (const s of stats.values()) {
    if (s.days < RHYTHM_EVIDENCE.days || s.sessions < RHYTHM_EVIDENCE.sessions) continue;
    const last8 = s.weekly.slice(-8);
    const weeksActive = last8.filter((w) => w.days > 0).length;
    // Activity in the weeks before the last two: what an interruption is measured against.
    const before = s.weekly.slice(-10, -2).filter((w) => w.days > 0).length;
    const daysSinceLast = Math.floor((startOfDay(now) - startOfDay(s.lastStart)) / DAY);
    const recentPerWeek = s.recentDays / 4;
    const priorPerWeek = s.priorDays / 4;
    let status: RhythmStatus | null = null;
    if (before >= RHYTHM_EVIDENCE.weeksActive && daysSinceLast >= RHYTHM_EVIDENCE.interruptedAfter && recentTracked >= RHYTHM_EVIDENCE.trackedRecent) status = 'interrupted';
    else if (weeksActive >= RHYTHM_EVIDENCE.weeksActive) {
      if (s.trend === 'rising' || s.trend === 'new') status = 'building';
      else if (s.trend === 'falling') status = 'slipping';
      else if (s.trend === 'steady' && s.daysPerWeek >= 1.5) status = 'steady';
    } else if ((s.trend === 'rising' || s.trend === 'new') && s.recentDays >= 4) status = 'building';
    if (!status) continue;
    out.push({ stat: s, status, recentPerWeek, priorPerWeek, weeksActive, daysSinceLast });
  }
  const rank: Record<RhythmStatus, number> = { interrupted: 0, building: 1, slipping: 2, steady: 3 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.stat.daysPerWeek - a.stat.daysPerWeek);
}

/* ---------- stated goals ---------- */

export interface GoalWeek {
  from: number;
  amount: number;
  hit: boolean;
}

export interface GoalAttention {
  goal: Goal;
  /** Completed periods in which the goal existed and enough was tracked to judge, oldest first. Weeks: last six. Days: last fourteen. */
  periods: GoalWeek[];
  hits: number;
  mean: number;
  median: number;
  /** Periods skipped because almost nothing was tracked in them. */
  skipped: number;
  /** Whole days since the last session in the goal's scope, or null when there is none at all. */
  daysSince: number | null;
  /** Share of the last two weeks' amount that fell on one single day (week goals in hours or sessions only). */
  burst: number | null;
}

export const GOAL_EVIDENCE = { periods: 4, neglectedDays: 10, trackedRecent: 5, burstShare: 0.7 } as const;

const medianOf = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** How attention to a time goal has matched its target over recent completed periods. */
export function goalAttention(goal: Goal, entries: Entry[], now: number): GoalAttention {
  const weekly = goal.period === 'week';
  const count = weekly ? 6 : 14;
  const today = startOfDay(now);
  const first = weekly ? weekStart(today) : today;
  const periods: GoalWeek[] = [];
  let skipped = 0;
  for (let i = count; i >= 1; i--) {
    const from = weekly ? addDays(first, -7 * i) : addDays(first, -i);
    const to = weekly ? addDays(from, 7) : addDays(from, 1);
    // The goal did not exist yet, or too little was tracked to say whether the target was met.
    if (to <= startOfDay(goal.createdAt)) continue;
    const tracked = trackedDaySet(entries, from, to, now).size;
    if (weekly ? tracked < 3 : tracked < 1) { skipped++; continue; }
    const amount = amountIn(entries, goal, from, to, now);
    periods.push({ from, amount, hit: amount >= goal.amount });
  }
  const scoped = scopeEntries(entries, goal.scope).filter((e) => activeMs(e, now) >= MIN && e.start <= now);
  const last = scoped.reduce<number | null>((n, e) => (n === null || e.start > n ? e.start : n), null);

  let burst: number | null = null;
  if (weekly && goal.metric !== 'days') {
    const from = addDays(first, -14);
    const perDay: number[] = [];
    for (let d = from; d < first; d = addDays(d, 1)) perDay.push(amountIn(entries, goal, d, addDays(d, 1), now));
    const sum = perDay.reduce((n, x) => n + x, 0);
    if (sum >= goal.amount * 0.5 && sum > 0) burst = Math.max(...perDay) / sum;
  }
  const amounts = periods.map((p) => p.amount);
  return {
    goal, periods, hits: periods.filter((p) => p.hit).length,
    mean: amounts.length ? amounts.reduce((n, x) => n + x, 0) / amounts.length : 0,
    median: medianOf(amounts), skipped,
    daysSince: last === null ? null : Math.floor((today - startOfDay(last)) / DAY),
    burst,
  };
}

/** A target the history suggests would be realistic: the usual amount, nudged up a little, in a tidy step. */
export function realisticTarget(a: GoalAttention): number | null {
  if (a.periods.length < GOAL_EVIDENCE.periods || a.median <= 0) return null;
  const step = a.goal.metric === 'hours' ? 0.5 : 1;
  const v = Math.max(step, Math.ceil((a.median * 1.1) / step) * step);
  return v < a.goal.amount ? v : null;
}

export interface OutcomeAttention {
  goal: Goal;
  daysLeft: number | null;
  remaining: number;
  fraction: number;
  /** Time in the goal's scope over the last seven days, if it has a scope. */
  weekMs: number | null;
  budgetFraction: number | null;
}

export function outcomeAttention(goal: Goal, entries: Entry[], now: number): OutcomeAttention {
  const o = outcomeProgress(goal, entries, now);
  const weekMs = hasScope(goal.scope) ? scopeEntries(entries, goal.scope).reduce((n, e) => n + activeMs(e, now, now - 7 * DAY, now), 0) : null;
  return { goal, daysLeft: o.daysLeft, remaining: o.total - o.done, fraction: o.fraction, weekMs, budgetFraction: o.budgetFraction };
}

/* ---------- projects ---------- */

export interface ProjectAttention {
  project: Project;
  stats: ProjectStats;
  /** Time on the project per week, the last four weeks oldest first, the current one last. */
  weeks: number[];
  /** Mean of the three weeks before the current one. */
  prevMean: number;
  daysQuiet: number | null;
}

export function projectAttention(projects: Project[], tasks: Task[], entries: Entry[], now: number): ProjectAttention[] {
  const today = dayKey(startOfDay(now));
  const thisWeek = weekStart(now);
  const out: ProjectAttention[] = [];
  for (const project of projects) {
    if (project.deleted || project.status !== 'active') continue;
    const stats = projectStats(project, tasks, entries, today, now);
    const weeks: number[] = [];
    for (let i = 3; i >= 0; i--) {
      const f = addDays(thisWeek, -7 * i);
      weeks.push(timeByProject(entries, tasks, f, addDays(f, 7), now).get(project.id) ?? 0);
    }
    out.push({
      project, stats, weeks,
      prevMean: (weeks[0] + weeks[1] + weeks[2]) / 3,
      daysQuiet: stats.lastActive === null ? null : Math.floor((startOfDay(now) - startOfDay(stats.lastActive)) / DAY),
    });
  }
  return out;
}

