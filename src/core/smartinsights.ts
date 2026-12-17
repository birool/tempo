import { T, locale, t, tn } from '../i18n';
import { restChecker } from './activities';
import { EVIDENCE, activitiesInPeriod, activityHistory, activityResolver, clockOf, type ActivityStats, type DayPart } from './activityintel';
import { alignedPrevious, personalBaseline, type Baseline, type Granularity, type Range } from './compare';
import { periodStats, weekStart, type PeriodStats, timeGoalProgress } from './insights';
import { FOCUS_EVIDENCE, SEQUENCE_EVIDENCE, WEEKEND_EVIDENCE, dayPartShift, focusWindow, quietStretch, sequences, weekdayContrasts } from './patterns';
import { planStats } from './planstats';
import { trackingQuality, historyStart, trackedDaySet, type TrackingQuality } from './quality';
import { GOAL_EVIDENCE, detectRhythms, goalAttention, outcomeAttention, projectAttention, realisticTarget, type Rhythm } from './rhythms';
import { fmtEstimate } from './tasks';
import { HOUR, MIN, addDays, fmtDuration, startOfDay } from './time';
import type { Category, Entry, Goal, ID, Project, Task } from './types';

/**
 * Observations found in the person's own history, each with what was seen, why it matters, the figures behind it,
 * a comparison where one applies, and an optional suggestion. Nothing is shown unless the data clears the thresholds
 * in `activityintel`, `patterns` and `rhythms`; when there is too little history the result says so instead.
 * Wording is written here, calculation lives in the modules above. Pure and deterministic: no model, no service.
 */

export type InsightArea = 'awareness' | 'patterns' | 'habits' | 'goals' | 'opportunities';
export const AREAS: InsightArea[] = ['awareness', 'patterns', 'habits', 'goals', 'opportunities'];

export type InsightLink =
  | { kind: 'activity'; key: string }
  | { kind: 'category'; id: ID | null }
  | { kind: 'project'; id: ID }
  | { kind: 'goal'; id: ID }
  | { kind: 'task'; id: ID }
  | { kind: 'entry'; id: ID }
  | { kind: 'plan' }
  | { kind: 'tab'; tab: 'time' | 'patterns' | 'goals' };

export interface Insight {
  id: string;
  area: InsightArea;
  tone: 'positive' | 'neutral' | 'attention';
  /** What was observed. */
  observed: string;
  /** Why it matters. */
  why: string;
  /** The data behind it. */
  evidence: { label: string; value: string }[];
  /** How it compares with earlier behaviour, when that applies. */
  compared?: string;
  /** An optional, realistic next step. */
  suggestion?: string;
  /** True when the evidence only just clears the bar: shown as an early signal. */
  tentative: boolean;
  weight: number;
  links: { label: string; link: InsightLink }[];
}

export interface InsightContext {
  entries: Entry[];
  tasks: Task[];
  goals: Goal[];
  projects: Project[];
  categories: Category[];
  g: Granularity;
  range: Range;
  now: number;
}

export interface Sufficiency {
  /** Days with anything tracked in the eight weeks up to the end of the period. */
  trackedDays: number;
  level: 'none' | 'thin' | 'ok';
}

export interface Analysis {
  insights: Insight[];
  sufficiency: Sufficiency;
  cur: PeriodStats;
  prev: PeriodStats;
  partial: boolean;
  baseline: Baseline | null;
  quality: TrackingQuality;
  rhythms: Rhythm[];
  activities: Map<string, ActivityStats>;
}

/** History needed before any pattern is attempted. */
export const MIN_TRACKED_DAYS = 7;

const pct = (n: number): string => `${Math.round(n * 100)}%`;
const hh = (h: number): string => `${String(h % 24).padStart(2, '0')}:00`;

const periodNoun = (g: Granularity): string => (g === 'day' ? t('day') : g === 'week' ? t('week') : t('month'));
const PART: Record<DayPart, string> = { morning: T('morning'), afternoon: T('afternoon'), evening: T('evening'), night: T('night') };
const PART_THE: Record<DayPart, string> = { morning: T('the morning'), afternoon: T('the afternoon'), evening: T('the evening'), night: T('the night') };
const partWord = (p: DayPart): string => t(PART[p]);
const partThe = (p: DayPart): string => t(PART_THE[p]);

/** Where the earlier figure comes from, ready to follow "against": "at the same point last week", "in the previous month". */
const refLabel = (g: Granularity, partial: boolean): string =>
  g === 'week' ? (partial ? t('at the same point last week') : t('in the previous week')) : g === 'month' ? (partial ? t('at the same point last month') : t('in the previous month')) : partial ? t('at the same point yesterday') : t('the day before');

export function analyze(ctx: InsightContext): Analysis {
  const { entries, categories, g, range, now } = ctx;
  const isRest = restChecker(categories);
  const asOf = Math.min(now, range.to);
  const cur = periodStats(entries, range.from, range.to, now, isRest);
  const prevA = alignedPrevious(g, range, now);
  const prev = periodStats(entries, prevA.range.from, prevA.range.to, now, isRest);
  const base = personalBaseline(entries, g, range, now, isRest, prevA.partial ? now - range.from : undefined);
  const first = historyStart(entries);
  const quality = trackingQuality(entries, range.from, range.to, now, { isRest, ...(first !== null ? { historyStart: first } : {}) });
  const trackedDays = trackedDaySet(entries, addDays(startOfDay(asOf), -55), addDays(startOfDay(asOf), 1), asOf).size;
  const sufficiency: Sufficiency = { trackedDays, level: trackedDays === 0 ? 'none' : trackedDays < MIN_TRACKED_DAYS ? 'thin' : 'ok' };
  const activities = activityHistory(entries, categories, asOf, isRest);
  const recentTracked = trackedDaySet(entries, addDays(startOfDay(asOf), -9), addDays(startOfDay(asOf), 1), asOf).size;
  const rhythms = detectRhythms(activities, asOf, recentTracked);
  const empty = { sufficiency, cur, prev, partial: prevA.partial, baseline: base, quality, rhythms, activities };
  if (sufficiency.level !== 'ok') return { insights: [], ...empty };

  const c: Calc = { ctx, isRest, asOf, cur, prev, prevPartial: prevA.partial, base, rhythms, activities, resolve: activityResolver(categories), name: (id) => (id ? categories.find((x) => x.id === id)?.name ?? t('Uncategorised') : t('No category')) };
  const found: Insight[] = [];
  for (const gen of [moreThanUsual, shortSessions, timeOfDay, focus, weekdayWeekend, chains, dayPartMove, consistencyUp, rhythmNotes, goalNotes, goalVsGrowth, outcomeNotes, projectNotes, estimateNotes, slippedTasks, roomForGoal]) found.push(...gen(c));
  // A routine that is already told as "more consistent this week" is not told again as "turning into a routine".
  const consistent = new Set(found.filter((i) => i.id.startsWith('consistent-')).map((i) => i.id.slice('consistent-'.length)));
  const unique = found.filter((i) => !(i.id.startsWith('building-') && consistent.has(i.id.slice('building-'.length))));
  return { insights: diversify(unique.filter((i) => i.weight > 0)), ...empty };
}

/** Best first, but never more than two in a row from one area, so the list is not all one subject. */
export function diversify(list: Insight[], max = 8): Insight[] {
  const left = [...list].sort((a, b) => b.weight - a.weight);
  const out: Insight[] = [];
  const used = new Map<InsightArea, number>();
  while (left.length && out.length < max) {
    let best = 0;
    let bestScore = -Infinity;
    left.forEach((i, k) => {
      const score = i.weight - 14 * (used.get(i.area) ?? 0);
      if (score > bestScore) { bestScore = score; best = k; }
    });
    const [pick] = left.splice(best, 1);
    used.set(pick.area, (used.get(pick.area) ?? 0) + 1);
    out.push(pick);
  }
  return out;
}

interface Calc {
  ctx: InsightContext;
  isRest: (e: Entry) => boolean;
  asOf: number;
  cur: PeriodStats;
  prev: PeriodStats;
  prevPartial: boolean;
  base: Baseline | null;
  rhythms: Rhythm[];
  activities: Map<string, ActivityStats>;
  resolve: ReturnType<typeof activityResolver>;
  name: (id: ID | null) => string;
}

const goalTitle = (goal: Goal, cats: Category[]): string => {
  if (goal.title.trim()) return goal.title.trim();
  const parts = [cats.find((x) => x.id === goal.scope.categoryId)?.name, goal.scope.tag ? `#${goal.scope.tag}` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : t('Everything I track');
};

const goalLinks = (goal: Goal): Insight['links'] => [{ label: t('Open goal'), link: { kind: 'goal', id: goal.id } }];

/* ---------- time awareness ---------- */

function moreThanUsual(c: Calc): Insight[] {
  const { base, cur, ctx } = c;
  if (!base || cur.awake < 2 * HOUR) return [];
  const minDiff = ctx.g === 'day' ? 45 * MIN : ctx.g === 'week' ? HOUR : 3 * HOUR;
  let pick: { id: ID | null; cur: number; usual: number } | null = null;
  for (const cat of cur.byCategory) {
    const usual = base.byCategory.get(cat.categoryId) ?? 0;
    if (cat.ms - usual < minDiff || cat.ms < usual * 1.5) continue;
    if (!pick || cat.ms - usual > pick.cur - pick.usual) pick = { id: cat.categoryId, cur: cat.ms, usual };
  }
  if (!pick) return [];
  const usualText = pick.usual < 15 * MIN ? t('almost nothing') : fmtDuration(pick.usual);
  return [{
    id: `more-${pick.id ?? 'none'}`, area: 'awareness', tone: 'neutral',
    observed: t('{name} took {cur} this {unit}, well above your usual {usual}.', { name: c.name(pick.id), cur: fmtDuration(pick.cur), unit: periodNoun(ctx.g), usual: usualText }),
    why: t('It is the biggest change from your usual pattern, so it explains most of how this {unit} differs.', { unit: periodNoun(ctx.g) }),
    evidence: [
      { label: t('This {unit}', { unit: periodNoun(ctx.g) }), value: fmtDuration(pick.cur) },
      { label: t('Usual'), value: usualText },
      { label: t('Difference'), value: `+${fmtDuration(pick.cur - pick.usual)}` },
    ],
    compared: t('Your usual is the average of {n} earlier tracked {unit}s.', { n: base.used, unit: periodNoun(ctx.g) }),
    tentative: base.used < 4,
    weight: 72 + Math.min(12, (pick.cur - pick.usual) / HOUR),
    links: [{ label: t('See where it went'), link: { kind: 'category', id: pick.id } }],
  }];
}

function shortSessions(c: Calc): Insight[] {
  const { cur } = c;
  if (cur.sessions < 6 || cur.shortSessions / cur.sessions < 0.4) return [];
  return [{
    id: 'short', area: 'opportunities', tone: 'neutral',
    observed: t('{short} of your {all} sessions were under 10 minutes.', { short: cur.shortSessions, all: cur.sessions }),
    why: t('Many very short sessions usually mean frequent switching, or one task logged in pieces.'),
    evidence: [{ label: t('Under 10 minutes'), value: String(cur.shortSessions) }, { label: t('All sessions'), value: String(cur.sessions) }],
    suggestion: t('Batching small tasks into one block saves the cost of switching, and makes the log easier to read.'),
    tentative: cur.sessions < 10,
    weight: 40,
    links: [{ label: t('See the sessions'), link: { kind: 'tab', tab: 'time' } }],
  }];
}

/* ---------- patterns ---------- */

function timeOfDay(c: Calc): Insight[] {
  const out: Insight[] = [];
  const inPeriod = activitiesInPeriod(c.ctx.entries, c.ctx.range.from, c.ctx.range.to, c.ctx.now, c.resolve, c.isRest);
  for (const a of inPeriod.slice(0, 6)) {
    const s = c.activities.get(a.key);
    if (!s?.usual || s.daysPerWeek < 1) continue;
    const u = s.usual;
    out.push({
      id: `tod-${s.key}`, area: 'patterns', tone: 'neutral',
      observed: t('{name} usually happens in {part}, around {time}.', { name: s.name, part: partThe(u.part), time: clockOf(u.around) }),
      why: t('A steady time of day is what makes something easy to keep doing.'),
      evidence: [
        { label: t('Sessions in {part}', { part: partThe(u.part) }), value: t('{n} of {all}', { n: u.sessions, all: u.of }) },
        { label: t('Days with it'), value: String(s.days) },
        { label: t('Median session'), value: fmtDuration(s.medianMs) },
      ],
      tentative: u.of < EVIDENCE.timeOfDaySessions * 1.5,
      weight: 52 + Math.min(8, s.daysPerWeek * 2) - (out.length ? 6 : 0),
      links: [{ label: t('About {name}', { name: s.name }), link: { kind: 'activity', key: s.key } }],
    });
    if (out.length >= 2) break;
  }
  return out;
}

function focus(c: Calc): Insight[] {
  const from = addDays(weekStart(c.asOf), -49);
  const w = focusWindow(c.ctx.entries, from, c.asOf, c.asOf, c.isRest);
  if (!w) return [];
  return [{
    id: 'focus', area: 'patterns', tone: 'positive',
    observed: t('Most of your long sessions start between {a} and {b}.', { a: hh(w.start), b: hh(w.end) }),
    why: t('Those are the hours in which you most often manage a long, uninterrupted block.'),
    evidence: [
      { label: t('Long sessions (45 min or more)'), value: t('{n} of {all}', { n: w.blocks, all: w.of }) },
      { label: t('On days'), value: String(w.days) },
      { label: t('Share'), value: pct(w.share) },
    ],
    suggestion: t('Consider keeping this window for work that needs depth, and moving meetings and small tasks elsewhere.'),
    tentative: w.of < FOCUS_EVIDENCE.blocks * 1.5,
    weight: 64,
    links: [{ label: t('Rhythm of the week'), link: { kind: 'tab', tab: 'patterns' } }],
  }];
}

function weekdayWeekend(c: Calc): Insight[] {
  const from = addDays(weekStart(c.asOf), -56);
  const top = weekdayContrasts(c.ctx.entries, from, c.asOf, c.asOf, c.isRest)[0];
  if (!top) return [];
  const wdText = top.weekdayAvg < 10 * MIN ? t('almost nothing') : fmtDuration(top.weekdayAvg);
  const weText = top.weekendAvg < 10 * MIN ? t('almost nothing') : fmtDuration(top.weekendAvg);
  return [{
    id: 'weekend', area: 'patterns', tone: 'neutral',
    observed: t('{name} looks different on weekends: {wd} on a tracked weekday, {we} on a tracked weekend day.', { name: c.name(top.categoryId), wd: wdText, we: weText }),
    why: t('A weekly average hides this: your weekdays and weekends follow different routines.'),
    evidence: [
      { label: t('Tracked weekday'), value: wdText }, { label: t('Tracked weekend day'), value: weText },
      { label: t('Days compared'), value: t('{wd} weekdays, {we} weekend days', { wd: top.weekdayDays, we: top.weekendDays }) },
    ],
    tentative: top.weekendDays < WEEKEND_EVIDENCE.weekendDays * 2,
    weight: 54,
    links: [{ label: t('See where it went'), link: { kind: 'category', id: top.categoryId } }],
  }];
}

function chains(c: Calc): Insight[] {
  const from = addDays(weekStart(c.asOf), -56);
  const s = sequences(c.ctx.entries, from, c.asOf, c.asOf, c.resolve, c.isRest)[0];
  if (!s) return [];
  return [{
    id: `chain-${s.a.key}-${s.b.key}`, area: 'patterns', tone: 'neutral',
    observed: t('{a} is usually followed by {b}.', { a: s.a.name, b: s.b.name }),
    why: t('Chains like this are the backbone of a routine: one reliable start carries the next activity with it.'),
    evidence: [
      { label: t('Followed by {b}', { b: s.b.name }), value: t('{n} of {all} times', { n: s.count, all: s.of }) },
      { label: t('Usual gap'), value: s.gapMin <= 1 ? t('straight away') : fmtDuration(s.gapMin * MIN) },
      { label: t('On days'), value: String(s.days) },
    ],
    tentative: s.count < SEQUENCE_EVIDENCE.count * 1.5,
    weight: 50,
    links: [{ label: t('About {name}', { name: s.a.name }), link: { kind: 'activity', key: s.a.key } }],
  }];
}

function dayPartMove(c: Calc): Insight[] {
  if (!c.base) return [];
  const m = dayPartShift(c.cur, c.base.periods);
  if (!m) return [];
  const more = m.cur > m.usual;
  return [{
    id: `daypart-${m.part}`, area: 'patterns', tone: 'neutral',
    observed: more
      ? t('More of your waking time moved into the {part}: {now} now, against {was} usually.', { part: partWord(m.part), now: pct(m.cur), was: pct(m.usual) })
      : t('Less of your waking time falls in the {part}: {now} now, against {was} usually.', { part: partWord(m.part), now: pct(m.cur), was: pct(m.usual) }),
    why: t('Where in the day your time goes shows whether a routine is moving, even when the total stays the same.'),
    evidence: [
      { label: t('{part}, this {unit}', { part: partWord(m.part), unit: periodNoun(c.ctx.g) }), value: fmtDuration(m.curMs) },
      { label: t('{part}, usually', { part: partWord(m.part) }), value: fmtDuration(m.usualMs) },
    ],
    compared: t('Usual is the average of {n} earlier tracked {unit}s.', { n: m.basis, unit: periodNoun(c.ctx.g) }),
    tentative: m.basis < 4,
    weight: 50,
    links: [{ label: t('Rhythm of the week'), link: { kind: 'tab', tab: 'patterns' } }],
  }];
}

/* ---------- habits ---------- */

function consistencyUp(c: Calc): Insight[] {
  const { ctx } = c;
  if (ctx.g === 'day') return [];
  const a = activitiesInPeriod(ctx.entries, ctx.range.from, ctx.range.to, ctx.now, c.resolve, c.isRest);
  const prevRange = alignedPrevious(ctx.g, ctx.range, ctx.now).range;
  const b = new Map(activitiesInPeriod(ctx.entries, prevRange.from, prevRange.to, ctx.now, c.resolve, c.isRest).map((x) => [x.key, x]));
  // Both stretches need several tracked days, or "more days" only says more days were tracked.
  if (c.cur.trackedDays < 3 || c.prev.trackedDays < 3) return [];
  let best: { a: (typeof a)[number]; before: number } | null = null;
  for (const x of a) {
    const before = b.get(x.key)?.days ?? 0;
    if (x.days < 3 || x.days - before < 2) continue;
    if (!best || x.days - before > best.a.days - best.before) best = { a: x, before };
  }
  if (!best) return [];
  const ref = refLabel(ctx.g, c.prevPartial);
  return [{
    id: `consistent-${best.a.key}`, area: 'habits', tone: 'positive',
    observed: t('{name} is becoming more consistent: {now} days this {unit}, against {was} {ref}.', { name: best.a.name, now: best.a.days, unit: periodNoun(ctx.g), was: best.before, ref }),
    why: t('Appearing on more separate days matters more for a routine than one long session.'),
    evidence: [
      { label: t('Days this {unit}', { unit: periodNoun(ctx.g) }), value: String(best.a.days) },
      { label: t('Days {ref}', { ref }), value: String(best.before) },
      { label: t('Time this {unit}', { unit: periodNoun(ctx.g) }), value: fmtDuration(best.a.ms) },
    ],
    suggestion: t('To keep it going, tie it to the time of day it already happens.'),
    tentative: false,
    weight: 66,
    links: [{ label: t('About {name}', { name: best.a.name }), link: { kind: 'activity', key: best.a.key } }],
  }];
}

function rhythmNotes(c: Calc): Insight[] {
  const out: Insight[] = [];
  for (const r of c.rhythms) {
    const s = r.stat;
    const link = [{ label: t('About {name}', { name: s.name }), link: { kind: 'activity', key: s.key } as InsightLink }];
    if (r.status === 'interrupted') {
      out.push({
        id: `paused-${s.key}`, area: 'habits', tone: 'attention',
        observed: t('{name} has paused: the last session was {n} days ago.', { name: s.name, n: r.daysSinceLast }),
        why: t('It had been a regular part of your weeks, and the days since were being tracked, so this is a real gap rather than missing data.'),
        evidence: [
          { label: t('Active weeks, of the last 8'), value: String(r.weeksActive) },
          { label: t('Days a week, before'), value: `${Math.round(r.priorPerWeek * 10) / 10}` },
          { label: t('Last session'), value: new Date(s.lastStart).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'short' }) },
        ],
        suggestion: t('If it still matters, one short session this week is an easy way back in.'),
        tentative: false, weight: 68, links: link,
      });
    } else if (r.status === 'slipping') {
      out.push({
        id: `slipping-${s.key}`, area: 'habits', tone: 'attention',
        observed: t('{name} appeared on {now} days in the last four weeks, down from {was} in the four before.', { name: s.name, now: s.recentDays, was: s.priorDays }),
        why: t('A routine that thins out gradually is easy to miss until it has stopped.'),
        evidence: [{ label: t('Last four weeks'), value: t('{n} days', { n: s.recentDays }) }, { label: t('Four weeks before'), value: t('{n} days', { n: s.priorDays }) }],
        suggestion: t('Look at what changed in your week, and decide whether to keep a fixed slot for it.'),
        tentative: false, weight: 60, links: link,
      });
    } else if (r.status === 'building') {
      out.push({
        id: `building-${s.key}`, area: 'habits', tone: 'positive',
        observed: t('{name} is turning into a routine: {now} days in the last four weeks, against {was} in the four before.', { name: s.name, now: s.recentDays, was: s.priorDays }),
        why: t('This was detected from your history; you did not set it up. It is worth deciding if you want to keep it.'),
        evidence: [{ label: t('Last four weeks'), value: t('{n} days', { n: s.recentDays }) }, { label: t('Four weeks before'), value: t('{n} days', { n: s.priorDays }) }],
        tentative: s.recentDays < 5, weight: 58, links: link,
      });
    }
  }
  return out.slice(0, 3);
}

/* ---------- goals and projects ---------- */

function goalNotes(c: Calc): Insight[] {
  const out: Insight[] = [];
  const cats = c.ctx.categories;
  for (const goal of c.ctx.goals) {
    if (goal.deleted || goal.status !== 'active' || goal.kind !== 'time') continue;
    const a = goalAttention(goal, c.ctx.entries, c.asOf);
    const title = goalTitle(goal, cats);
    const unit = goal.period === 'week' ? t('weeks') : t('days');
    if (a.periods.length >= GOAL_EVIDENCE.periods && a.hits <= Math.floor(a.periods.length / 4)) {
      const target = realisticTarget(a);
      const fmt = (v: number): string => (goal.metric === 'hours' ? fmtDuration(v * HOUR) : `${Math.round(v * 10) / 10}`);
      out.push({
        id: `goal-miss-${goal.id}`, area: 'goals', tone: 'attention',
        observed: t('You reached “{title}” in {hits} of the last {n} {unit}.', { title, hits: a.hits, n: a.periods.length, unit }),
        why: t('A target that is missed most of the time stops guiding decisions: either life has no room for it yet, or it is set too high.'),
        evidence: [
          { label: t('Target'), value: fmt(goal.amount) },
          { label: t('Usual amount'), value: fmt(a.median) },
          { label: t('Reached'), value: t('{hits} of {n}', { hits: a.hits, n: a.periods.length }) },
        ],
        suggestion: target !== null
          ? t('Either protect a regular slot to reach {target}, or set the target to about {mine} for now, which matches what you have been doing.', { target: fmt(goal.amount), mine: fmt(target) })
          : t('Protect a regular slot for it, or shrink it to something you can keep up.'),
        tentative: a.periods.length < 5, weight: 80, links: goalLinks(goal),
      });
    }
    if (a.daysSince !== null && a.daysSince >= GOAL_EVIDENCE.neglectedDays && goal.period === 'week') {
      const tracked = trackedDaySet(c.ctx.entries, addDays(startOfDay(c.asOf), -9), addDays(startOfDay(c.asOf), 1), c.asOf).size;
      if (tracked >= GOAL_EVIDENCE.trackedRecent) {
        out.push({
          id: `goal-quiet-${goal.id}`, area: 'goals', tone: 'attention',
          observed: t('There has been no time on “{title}” for {n} days.', { title, n: a.daysSince }),
          why: t('You have been tracking other things in that time, so it is not just missing data.'),
          evidence: [{ label: t('Days since the last session'), value: String(a.daysSince) }, { label: t('Days tracked in the last ten'), value: String(tracked) }],
          suggestion: t('A short session soon keeps it alive; it does not have to be a full one.'),
          tentative: false, weight: 74, links: goalLinks(goal),
        });
      }
    }
    if (a.burst !== null && a.burst >= GOAL_EVIDENCE.burstShare && a.hits < a.periods.length) {
      out.push({
        id: `goal-burst-${goal.id}`, area: 'goals', tone: 'neutral',
        observed: t('{pct} of the time on “{title}” over the last two weeks fell on a single day.', { pct: pct(a.burst), title }),
        why: t('One big day shows effort, but not whether the goal is part of your routine.'),
        evidence: [{ label: t('Share on the busiest day'), value: pct(a.burst) }],
        suggestion: t('Try a shorter session on one or two other days.'),
        tentative: true, weight: 48, links: goalLinks(goal),
      });
    }
  }
  return out.slice(0, 3);
}

/** Time went somewhere else while a goal's own area stayed flat. */
function goalVsGrowth(c: Calc): Insight[] {
  const { prev, cur, ctx } = c;
  if (prev.awake < 2 * HOUR || cur.awake < 2 * HOUR) return [];
  const cats = ctx.categories;
  const prevBy = new Map(prev.byCategory.map((x) => [x.categoryId, x.ms]));
  for (const goal of ctx.goals) {
    if (goal.deleted || goal.status !== 'active' || goal.kind !== 'time' || !goal.scope.categoryId) continue;
    const id = goal.scope.categoryId;
    const now = cur.byCategory.find((x) => x.categoryId === id)?.ms ?? 0;
    const before = prevBy.get(id) ?? 0;
    if (before < 30 * MIN || Math.abs(now - before) / before > 0.15) continue;
    if (timeGoalProgress(goal, ctx.entries, c.asOf).pace !== 'behind') continue;
    let grew: { id: ID | null; delta: number } | null = null;
    for (const x of cur.byCategory) {
      if (x.categoryId === id) continue;
      const d = x.ms - (prevBy.get(x.categoryId) ?? 0);
      if (d >= 90 * MIN && d >= (prevBy.get(x.categoryId) ?? 0) * 0.3 && (!grew || d > grew.delta)) grew = { id: x.categoryId, delta: d };
    }
    if (!grew) continue;
    const ref = refLabel(ctx.g, c.prevPartial);
    return [{
      id: `goal-shift-${goal.id}`, area: 'goals', tone: 'neutral',
      observed: t('{other} grew by {more}, while {name} stayed about the same ({now}).', { other: c.name(grew.id), more: fmtDuration(grew.delta), name: c.name(id), now: fmtDuration(now) }),
      why: t('“{title}” is a stated priority and is behind this {unit}, while the extra time went somewhere you did not set a goal for.', { title: goalTitle(goal, cats), unit: periodNoun(ctx.g) }),
      evidence: [
        { label: t('{name}, now', { name: c.name(id) }), value: fmtDuration(now) },
        { label: t('{name}, {ref}', { name: c.name(id), ref }), value: fmtDuration(before) },
        { label: t('{name}, change', { name: c.name(grew.id) }), value: `+${fmtDuration(grew.delta)}` },
      ],
      suggestion: t('Decide whether the shift was intended. If not, move a small part of it back to “{title}”.', { title: goalTitle(goal, cats) }),
      tentative: false, weight: 70, links: goalLinks(goal),
    }];
  }
  return [];
}

function outcomeNotes(c: Calc): Insight[] {
  const out: Insight[] = [];
  const cats = c.ctx.categories;
  for (const goal of c.ctx.goals) {
    if (goal.deleted || goal.status !== 'active' || goal.kind !== 'outcome') continue;
    const o = outcomeAttention(goal, c.ctx.entries, c.asOf);
    const title = goalTitle(goal, cats);
    const next = goal.milestones.find((m) => !m.done)?.text;
    if (o.daysLeft !== null && o.remaining > 0 && o.daysLeft < 0) {
      out.push({
        id: `outcome-late-${goal.id}`, area: 'goals', tone: 'attention',
        observed: t('“{title}” is {n} days past its date, with {left} milestones still open.', { title, n: Math.abs(o.daysLeft), left: o.remaining }),
        why: t('An overdue date that stays unchanged teaches you to ignore dates.'),
        evidence: [{ label: t('Milestones left'), value: String(o.remaining) }, { label: t('Time on it, last 7 days'), value: o.weekMs === null ? '–' : fmtDuration(o.weekMs) }],
        suggestion: t('Move the date to one you believe, or cut a milestone.'),
        tentative: false, weight: 90, links: goalLinks(goal),
      });
    } else if (o.daysLeft !== null && o.daysLeft <= 14 && o.remaining > 0 && o.fraction < 0.8) {
      out.push({
        id: `outcome-due-${goal.id}`, area: 'goals', tone: 'attention',
        observed: tn(o.daysLeft, '“{title}” is due in {n} day with {left} milestones open.', '“{title}” is due in {n} days with {left} milestones open.', { title, left: o.remaining }),
        why: t('The time left is short compared with the work still open.'),
        evidence: [{ label: t('Progress'), value: pct(o.fraction) }, { label: t('Time on it, last 7 days'), value: o.weekMs === null ? '–' : fmtDuration(o.weekMs) }, ...(next ? [{ label: t('Next milestone'), value: next }] : [])],
        suggestion: next ? t('Plan “{next}” on a specific day this week.', { next }) : t('Plan the next step on a specific day this week.'),
        tentative: false, weight: 85, links: [...goalLinks(goal), { label: t('Plan a day'), link: { kind: 'plan' } }],
      });
    }
    if (o.budgetFraction !== null && o.budgetFraction >= 0.8 && o.budgetFraction - o.fraction >= 0.25) {
      out.push({
        id: `outcome-budget-${goal.id}`, area: 'goals', tone: 'attention',
        observed: t('“{title}” has used {spent} of its time budget but only {progress} of its milestones are done.', { title, spent: pct(o.budgetFraction), progress: pct(o.fraction) }),
        why: t('Time is being used faster than the work is getting finished.'),
        evidence: [{ label: t('Budget used'), value: pct(o.budgetFraction) }, { label: t('Milestones done'), value: pct(o.fraction) }],
        suggestion: t('Review the estimate, or reduce what the goal includes.'),
        tentative: false, weight: 76, links: goalLinks(goal),
      });
    }
  }
  return out.slice(0, 2);
}

function projectNotes(c: Calc): Insight[] {
  const out: Insight[] = [];
  for (const p of projectAttention(c.ctx.projects, c.ctx.tasks, c.ctx.entries, c.asOf)) {
    const { stats: s, project } = p;
    if (s.health === 'at-risk' || s.health === 'overdue') {
      out.push({
        id: `project-risk-${project.id}`, area: 'goals', tone: 'attention',
        observed: s.health === 'overdue'
          ? t('{name} is past its due date with {open} tasks still open.', { name: project.name, open: s.open })
          : t('{name} may not make its date: {days} days left and {progress} of the tasks done.', { name: project.name, days: s.daysLeft ?? 0, progress: pct(s.progress) }),
        why: t('Open tasks, the date and the progress do not add up yet.'),
        evidence: [{ label: t('Open tasks'), value: String(s.open) }, { label: t('Overdue tasks'), value: String(s.overdue) }, { label: t('Time on it, this week'), value: fmtDuration(p.weeks[3]) }],
        suggestion: s.next ? t('Next task: “{next}”.', { next: s.next.title }) : undefined,
        tentative: false, weight: 78, links: [{ label: t('Open project'), link: { kind: 'project', id: project.id } }],
      });
    } else if (s.health === 'idle' && p.daysQuiet !== null) {
      out.push({
        id: `project-quiet-${project.id}`, area: 'goals', tone: 'attention',
        observed: t('{name} has had no activity for {n} days, with {open} tasks still open.', { name: project.name, n: p.daysQuiet, open: s.open }),
        why: t('Projects that go quiet for a few weeks usually need a deliberate restart, or an honest pause.'),
        evidence: [{ label: t('Open tasks'), value: String(s.open) }, { label: t('Last activity'), value: t('{n} days ago', { n: p.daysQuiet }) }],
        suggestion: s.next ? t('A small next step: “{next}”. Or pause the project.', { next: s.next.title }) : t('Pick one next task, or pause the project.'),
        tentative: false, weight: 62, links: [{ label: t('Open project'), link: { kind: 'project', id: project.id } }],
      });
    }
  }
  return out.slice(0, 2);
}

/* ---------- opportunities ---------- */

function estimateNotes(c: Calc): Insight[] {
  const { ctx } = c;
  const st = planStats(ctx.tasks, ctx.entries, ctx.range.from, ctx.range.to, ctx.now);
  // Estimates need a stretch of tasks, not one of them, so a week or a month is looked at, never a single day.
  const wide = ctx.g === 'day' ? planStats(ctx.tasks, ctx.entries, addDays(ctx.range.from, -27), ctx.range.to, ctx.now) : st;
  if (wide.accuracy === null || wide.estimated < 60) return [];
  const a = wide.accuracy;
  if (a > 1.15) {
    const add = Math.round(((a - 1) * 100) / 5) * 5;
    return [{
      id: 'estimates-long', area: 'opportunities', tone: 'neutral',
      observed: t('Finished tasks took {pct} longer than you estimated.', { pct: pct(a - 1) }),
      why: t('If estimates run short every time, plans are packed too tightly to hold.'),
      evidence: [{ label: t('Estimated'), value: fmtEstimate(wide.estimated) }, { label: t('Actually spent'), value: fmtEstimate(wide.spent) }, ...(wide.overruns[0] ? [{ label: t('Biggest overrun'), value: wide.overruns[0].task.title }] : [])],
      suggestion: t('Add about {add}% to your next estimates and the day will hold.', { add }),
      tentative: wide.estimated < 120, weight: 70,
      links: wide.overruns[0] ? [{ label: t('Open task'), link: { kind: 'task', id: wide.overruns[0].task.id } }] : [{ label: t('Plan a day'), link: { kind: 'plan' } }],
    }];
  }
  if (a < 0.85) {
    return [{
      id: 'estimates-short', area: 'opportunities', tone: 'positive',
      observed: t('Finished tasks took {pct} less time than you estimated.', { pct: pct(1 - a) }),
      why: t('You may be planning more room than you need.'),
      evidence: [{ label: t('Estimated'), value: fmtEstimate(wide.estimated) }, { label: t('Actually spent'), value: fmtEstimate(wide.spent) }],
      suggestion: t('You could plan a little more into each day.'),
      tentative: wide.estimated < 120, weight: 45, links: [{ label: t('Plan a day'), link: { kind: 'plan' } }],
    }];
  }
  return [];
}

function slippedTasks(c: Calc): Insight[] {
  const st = planStats(c.ctx.tasks, c.ctx.entries, c.ctx.range.from, c.ctx.range.to, c.ctx.now);
  const tsk = st.slipped[0];
  if (!tsk) return [];
  return [{
    id: `slip-${tsk.id}`, area: 'opportunities', tone: 'attention',
    observed: t('“{title}” has been moved to a later day {n} times.', { title: tsk.title, n: tsk.carried ?? 0 }),
    why: t('A task that keeps slipping is usually too big, too vague, or not a real priority.'),
    evidence: [{ label: t('Times moved'), value: String(tsk.carried ?? 0) }, ...(tsk.estimate ? [{ label: t('Estimate'), value: fmtEstimate(tsk.estimate) }] : [])],
    suggestion: t('Break it into a first small step, or let it go.'),
    tentative: false, weight: 56, links: [{ label: t('Open task'), link: { kind: 'task', id: tsk.id } }],
  }];
}

/** Where a goal could fit: a recurring stretch of the weekday in which nothing is recorded. Silence is not proof of free time. */
function roomForGoal(c: Calc): Insight[] {
  const behind = c.ctx.goals.find((goal) => {
    if (goal.deleted || goal.status !== 'active' || goal.kind !== 'time') return false;
    const a = goalAttention(goal, c.ctx.entries, c.asOf);
    return a.periods.length >= GOAL_EVIDENCE.periods && a.hits <= Math.floor(a.periods.length / 2) && goal.period === 'week';
  });
  if (!behind) return [];
  const q = quietStretch(c.ctx.entries, addDays(weekStart(c.asOf), -56), c.asOf, c.asOf, c.isRest);
  if (!q) return [];
  const title = goalTitle(behind, c.ctx.categories);
  return [{
    id: `room-${behind.id}`, area: 'opportunities', tone: 'neutral',
    observed: t('On {n} of {all} tracked weekdays, nothing is recorded between {a} and {b}.', { n: q.empty, all: q.of, a: hh(q.start), b: hh(q.end) }),
    why: t('“{title}” keeps falling short of its target. This is a recurring stretch where it could fit, if that time is really free.', { title }),
    evidence: [{ label: t('Empty on'), value: t('{n} of {all} weekdays', { n: q.empty, all: q.of }) }, { label: t('Stretch'), value: `${hh(q.start)}–${hh(q.end)}` }],
    suggestion: t('This is silence in your log, not proof of free time. If you are busy then, tracking it will sharpen these reports; if you are free, try one session there next week.'),
    tentative: true, weight: 60, links: goalLinks(behind),
  }];
}

