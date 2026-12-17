import { describe, expect, it } from 'vitest';
import { EVIDENCE, activitiesInPeriod, activityHistory, activityResolver, trendOf, usualTime } from '../src/core/activityintel';
import { alignedPrevious, coverageDifference, delta, fmtPct, monthRange, personalBaseline, rangeOf, shiftRange, comparisonRows } from '../src/core/compare';
import { periodStats, weekRange } from '../src/core/insights';
import { dayPartShift, focusWindow, quietStretch, sequences, weekdayContrasts } from '../src/core/patterns';
import { overlapsIn, qualityNotes, trackedDaySet, trackingQuality } from '../src/core/quality';
import { detectRhythms, goalAttention, realisticTarget } from '../src/core/rhythms';
import { seedCategories } from '../src/core/schema';
import { analyze, diversify, type Insight, type InsightContext } from '../src/core/smartinsights';
import { DAY, HOUR, MIN, addDays } from '../src/core/time';
import type { Category, Entry, Goal } from '../src/core/types';

const catMap = seedCategories(0);
const cats: Category[] = Object.values(catMap);
// Thursday 26 Nov 2026, 15:00 local. The week starts Monday 23 Nov.
const NOW = new Date(2026, 10, 26, 15, 0, 0).getTime();
const MON = new Date(2026, 10, 23).getTime();
const at = (d: number, h: number, m = 0) => addDays(MON, d) + h * HOUR + m * MIN;
let n = 0;
const entry = (over: Partial<Entry>): Entry => ({
  id: `e${++n}`, title: 'x', categoryId: 'cat-work', tags: [], start: at(0, 9), end: at(0, 10), pauses: [], data: {},
  note: '', source: 'timer', createdAt: NOW, updatedAt: NOW, ...over,
});
const rest = () => false;
const goal = (over: Partial<Goal>): Goal => ({
  id: 'g1', kind: 'time', title: 'Learn', scope: { categoryId: 'cat-learning' }, metric: 'hours', amount: 5, period: 'week', milestones: [], status: 'active',
  createdAt: at(-70, 9), updatedAt: at(-70, 9), ...over,
});

/** `weeks` weeks of regular weekday work before this one, plus whatever `extra` adds for a given day offset from Monday. */
function history(weeks: number, extra: (d: number) => Entry[] = () => []): Entry[] {
  const out: Entry[] = [];
  for (let d = -7 * weeks; d <= 3; d++) {
    const dow = ((d % 7) + 7) % 7;
    if (dow < 5) out.push(entry({ title: 'Pdf reader', start: at(d, 9), end: at(d, 12) }));
    out.push(...extra(d));
  }
  return out;
}

describe('tracking quality', () => {
  it('counts time covered by two entries once as overlap, and never for entries that merely touch', () => {
    const a = entry({ start: at(0, 9), end: at(0, 11) });
    const b = entry({ start: at(0, 10), end: at(0, 12) });
    const touching = entry({ start: at(0, 12), end: at(0, 13) });
    const o = overlapsIn([a, b, touching], MON, addDays(MON, 7), NOW);
    expect(o.ms).toBe(HOUR);
    expect(o.pairs).toBe(1);
    expect(o.first?.a.id).toBe(a.id);
    expect(overlapsIn([a, touching], MON, addDays(MON, 7), NOW).ms).toBe(0);
  });
  it('treats three entries stacked on one stretch as one stretch of overlap', () => {
    const list = [entry({ start: at(0, 9), end: at(0, 11) }), entry({ start: at(0, 9), end: at(0, 11) }), entry({ start: at(0, 9), end: at(0, 11) })];
    expect(overlapsIn(list, MON, addDays(MON, 7), NOW).ms).toBe(2 * HOUR);
  });
  it('separates a running timer from one that was forgotten', () => {
    const fresh = entry({ start: NOW - HOUR, end: null });
    const forgotten = entry({ start: NOW - 14 * HOUR, end: null });
    const q = trackingQuality([fresh, forgotten], MON, addDays(MON, 7), NOW);
    expect(q.open).toHaveLength(2);
    expect(q.staleOpen.map((e) => e.id)).toEqual([forgotten.id]);
    expect(qualityNotes(q, 5 * HOUR)[0].kind).toBe('stale');
  });
  it('reports empty days only after they have passed, and not before the first day anything was tracked', () => {
    const list = [entry({ start: at(0, 9), end: at(0, 10) }), entry({ start: at(2, 9), end: at(2, 10) })];
    expect(trackingQuality(list, MON, addDays(MON, 7), NOW).emptyDays).toEqual([addDays(MON, 1)]);
    // Wednesday is today's neighbour; Thursday is today and the rest is the future: none of them are "missed".
    expect(trackingQuality(list, MON, addDays(MON, 7), NOW, { historyStart: at(2, 0) }).emptyDays).toEqual([]);
  });
  it('flags a large share of uncategorised waking time and ignores rest', () => {
    const list = [entry({ categoryId: null, start: at(0, 9), end: at(0, 12) }), entry({ start: at(0, 13), end: at(0, 17) }), entry({ categoryId: null, title: 'Sleep', start: at(0, 22), end: at(1, 6) })];
    const q = trackingQuality(list, MON, addDays(MON, 7), NOW, { isRest: (e) => e.title === 'Sleep' });
    expect(q.uncategorised).toEqual({ ms: 3 * HOUR, sessions: 1 });
    expect(qualityNotes(q, 7 * HOUR).some((x) => x.kind === 'uncategorised')).toBe(true);
  });
  it('finds tracked days from partial entries', () => {
    const days = trackedDaySet([entry({ start: at(0, 22), end: at(1, 2) })], MON, addDays(MON, 7), NOW);
    expect([...days].sort()).toEqual([MON, addDays(MON, 1)]);
  });
});

describe('periods and comparisons', () => {
  it('finds calendar months with the correct lengths', () => {
    expect(monthRange(NOW)).toEqual({ from: new Date(2026, 10, 1).getTime(), to: new Date(2026, 11, 1).getTime() });
    expect(shiftRange('month', monthRange(NOW), -1)).toEqual({ from: new Date(2026, 9, 1).getTime(), to: new Date(2026, 10, 1).getTime() });
    expect(shiftRange('month', monthRange(new Date(2026, 0, 20).getTime()), -1).from).toBe(new Date(2025, 11, 1).getTime());
    expect(rangeOf('week', NOW)).toEqual(weekRange(NOW));
  });
  it('compares a week in progress with the same stretch of the week before, and a finished week with the whole week', () => {
    const cur = rangeOf('week', NOW);
    const a = alignedPrevious('week', cur, NOW);
    expect(a.partial).toBe(true);
    expect(a.range.from).toBe(addDays(MON, -7));
    expect(a.range.to).toBe(addDays(MON, -7) + (NOW - MON));
    const done = alignedPrevious('week', shiftRange('week', cur, -1), NOW);
    expect(done.partial).toBe(false);
    expect(done.range.from).toBe(addDays(MON, -14));
    expect(done.range.to).toBe(addDays(MON, -7));
  });
  it('compares a month in progress with the same number of days of the month before', () => {
    const a = alignedPrevious('month', monthRange(NOW), NOW);
    expect(a.partial).toBe(true);
    expect(a.range.to - a.range.from).toBe(NOW - monthRange(NOW).from);
  });
  it('gives a percentage only when the earlier figure can carry one', () => {
    expect(delta(2 * HOUR, 10 * MIN).pct).toBeNull();
    expect(delta(3 * HOUR, 2 * HOUR)).toMatchObject({ pct: 0.5, direction: 'up' });
    expect(fmtPct(delta(3 * HOUR, 2 * HOUR))).toBe('+50%');
    expect(fmtPct(delta(HOUR, 2 * HOUR))).toBe('−50%');
    expect(delta(2 * HOUR + 5 * MIN, 2 * HOUR).direction).toBe('flat');
    expect(fmtPct(delta(HOUR, 10 * MIN))).toBeNull();
  });
  it('warns when two periods are not tracked equally well', () => {
    const cur = periodStats([entry({ start: at(0, 9), end: at(0, 12) })], MON, addDays(MON, 7), NOW);
    const full = history(1);
    const prev = periodStats(full, addDays(MON, -7), MON, NOW);
    const diff = coverageDifference(cur, prev);
    expect(diff).toMatchObject({ curDays: 1, prevDays: 5 });
    expect(coverageDifference(prev, prev)).toBeNull();
  });
  it('builds a usual figure only from periods that were tracked well enough, and not from too few', () => {
    const cur = rangeOf('week', NOW);
    const good = history(3);
    const base = personalBaseline(good, 'week', cur, NOW, rest);
    expect(base?.used).toBe(3);
    // A week with one tracked day does not count as usual.
    const thin = good.filter((e) => e.start < addDays(MON, -14) || e.start >= addDays(MON, -7) || e.start < addDays(MON, -13));
    const baseThin = personalBaseline(thin, 'week', cur, NOW, rest);
    expect(baseThin).toBeNull();
    expect(personalBaseline(history(2), 'week', cur, NOW, rest)).toBeNull();
  });
  it('sets a day in progress against the same weekdays up to the same time', () => {
    const e = history(4);
    const { rows, cur } = comparisonRows(e, 'day', rangeOf('day', NOW), NOW, rest);
    expect(cur.awake).toBe(3 * HOUR);
    const usual = rows.find((r) => r.id === 'usual');
    expect(usual?.partial).toBe(true);
    // Thursdays 09:00–12:00 against Thursday so far (09:00–12:00): the same, so flat.
    expect(usual?.d.direction).toBe('flat');
  });
});

describe('activities', () => {
  const withActivity: Category[] = cats.map((c) => (c.id === 'cat-exercise' ? { ...c, activities: [{ id: 'walk', name: 'Walk', aliases: ['wlk', 'evening stroll'] }] } : c));
  it('treats spellings from the library as one activity, and anything else by title and category', () => {
    const r = activityResolver(withActivity);
    expect(r({ title: 'Evening stroll', categoryId: null })?.key).toBe('lib:walk');
    expect(r({ title: 'walk', categoryId: 'cat-exercise' })?.key).toBe('lib:walk');
    expect(r({ title: 'Pdf reader', categoryId: 'cat-work' })?.key).toBe(r({ title: ' pdf  reader ', categoryId: 'cat-work' })?.key);
    expect(r({ title: 'Pdf reader', categoryId: 'cat-work' })?.key).not.toBe(r({ title: 'Pdf reader', categoryId: 'cat-learning' })?.key);
    expect(r({ title: '   ', categoryId: null })).toBeNull();
  });
  it('lists activities in a period with time, sessions and days, leaving rest out', () => {
    const list = [
      entry({ title: 'Pdf reader', start: at(0, 9), end: at(0, 11) }), entry({ title: 'Pdf reader', start: at(1, 9), end: at(1, 10) }),
      entry({ title: 'Sleep', start: at(0, 23), end: at(1, 7) }),
    ];
    const a = activitiesInPeriod(list, MON, addDays(MON, 7), NOW, activityResolver(cats), (e) => e.title === 'Sleep');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ name: 'Pdf reader', ms: 3 * HOUR, sessions: 2, days: 2 });
  });
  it('gives a usual time of day only with enough sessions, days and agreement', () => {
    const mornings = [0, 1, 2, 3, 4, 5].map((d) => at(d - 7, 7, 30 + d));
    expect(usualTime(mornings, 6)).toMatchObject({ part: 'morning', sessions: 6, of: 6, around: 7 * 60 + 30 });
    expect(usualTime(mornings.slice(0, EVIDENCE.timeOfDaySessions - 1), 4)).toBeNull();
    expect(usualTime(mornings, 2)).toBeNull();
    const mixed = [at(0, 7), at(1, 8), at(2, 13), at(3, 19), at(4, 20), at(5, 14)];
    expect(usualTime(mixed, 6)).toBeNull();
  });
  it('computes average and median session length, and active days per week', () => {
    const e = [10, 20, 90].map((m, i) => entry({ title: 'Reading', categoryId: 'cat-reading', start: at(-7 + i, 20), end: at(-7 + i, 20) + m * MIN }));
    const s = [...activityHistory(e, cats, NOW, rest).values()][0];
    expect(s.sessions).toBe(3);
    expect(s.medianMs).toBe(20 * MIN);
    expect(s.avgMs).toBe(40 * MIN);
    expect(s.days).toBe(3);
  });
  it('only calls something rising or fading when both four-week windows were really tracked', () => {
    const recentFrom = addDays(NOW, -27);
    expect(trendOf(8, 2, 0, NOW, recentFrom, 20, 20)).toBe('rising');
    expect(trendOf(2, 8, 0, NOW, recentFrom, 20, 20)).toBe('falling');
    expect(trendOf(6, 6, 0, NOW, recentFrom, 20, 20)).toBe('steady');
    expect(trendOf(8, 2, 0, NOW, recentFrom, 6, 20)).toBe('unclear');
    expect(trendOf(0, 6, 0, recentFrom - 5 * DAY, recentFrom, 20, 20)).toBe('faded');
    expect(trendOf(5, 0, NOW - 10 * DAY, NOW, recentFrom, 20, 20)).toBe('new');
    expect(trendOf(5, 0, NOW - 10 * DAY, NOW, recentFrom, 20, 4)).toBe('unclear');
  });
});

describe('patterns', () => {
  it('finds categories that differ between tracked weekdays and weekend days, not from untracked days', () => {
    const list: Entry[] = [];
    for (let w = 1; w <= 5; w++) {
      for (let d = 0; d < 7; d++) {
        const day = -7 * w + d;
        if (d < 5) list.push(entry({ title: 'Pdf reader', start: at(day, 9), end: at(day, 13) }));
        else if (w <= 4) list.push(entry({ title: 'Hike', categoryId: 'cat-exercise', start: at(day, 10), end: at(day, 13) }));
      }
    }
    const c = weekdayContrasts(list, addDays(MON, -56), MON, NOW, rest);
    expect(c.map((x) => x.categoryId).sort()).toEqual(['cat-exercise', 'cat-work']);
    expect(c.find((x) => x.categoryId === 'cat-work')).toMatchObject({ weekdayAvg: 4 * HOUR, weekendAvg: 0 });
    expect(weekdayContrasts(list.slice(0, 6), addDays(MON, -56), MON, NOW, rest)).toEqual([]);
  });
  it('finds what usually follows what, only when it happens often and straight after', () => {
    const list: Entry[] = [];
    for (let d = -10; d < -2; d++) {
      list.push(entry({ title: 'Reading', categoryId: 'cat-reading', start: at(d, 20), end: at(d, 20, 30) }));
      list.push(entry({ title: 'Walk', categoryId: 'cat-exercise', start: at(d, 20, 40), end: at(d, 21, 10) }));
    }
    const r = activityResolver(cats);
    const s = sequences(list, addDays(MON, -30), MON, NOW, r, rest);
    expect(s[0]).toMatchObject({ count: 8, of: 8, gapMin: 10 });
    expect(s[0].a.name).toBe('Reading');
    expect(s[0].b.name).toBe('Walk');
    expect(sequences(list.slice(0, 6), addDays(MON, -30), MON, NOW, r, rest)).toEqual([]);
    // A long wait between the two is not "followed by".
    const apart = list.map((e) => (e.title === 'Walk' ? { ...e, start: e.start + 3 * HOUR, end: (e.end as number) + 3 * HOUR } : e));
    expect(sequences(apart, addDays(MON, -30), MON, NOW, r, rest)).toEqual([]);
  });
  it('finds the hours long sessions start in', () => {
    const list = [0, 1, 2, 3, 4, 7, 8, 9, 10].map((d) => entry({ start: at(d - 14, 9, 15), end: at(d - 14, 11) }));
    expect(focusWindow(list, addDays(MON, -30), MON, NOW, rest)).toMatchObject({ start: 8, end: 11, blocks: 9, of: 9 });
    expect(focusWindow(list.slice(0, 5), addDays(MON, -30), MON, NOW, rest)).toBeNull();
    const short = list.map((e) => ({ ...e, end: e.start + 20 * MIN }));
    expect(focusWindow(short, addDays(MON, -30), MON, NOW, rest)).toBeNull();
  });
  it('notices when the balance of the day moves, only against enough earlier periods', () => {
    const mornings = (w: number) => [0, 1, 2, 3].map((d) => entry({ start: at(d - 7 * w, 8), end: at(d - 7 * w, 12) }));
    const evenings = (w: number) => [0, 1, 2, 3].map((d) => entry({ start: at(d - 7 * w, 18), end: at(d - 7 * w, 22) }));
    const before = [1, 2, 3, 4].map((w) => periodStats(mornings(w), addDays(MON, -7 * w), addDays(MON, -7 * w + 7), NOW));
    const cur = periodStats([...mornings(0), ...evenings(0)], MON, addDays(MON, 7), NOW);
    const m = dayPartShift(cur, before);
    expect(m?.part).toBe('evening');
    expect(m!.cur).toBeCloseTo(0.5);
    expect(m!.usual).toBe(0);
    expect(dayPartShift(cur, before.slice(0, 2))).toBeNull();
  });
  it('finds a recurring quiet stretch inside the usual waking span, from tracked weekdays only', () => {
    const list: Entry[] = [];
    for (let w = 1; w <= 4; w++) for (let d = 0; d < 5; d++) {
      const day = -7 * w + d;
      list.push(entry({ start: at(day, 8), end: at(day, 12) }), entry({ start: at(day, 15), end: at(day, 18) }));
    }
    const q = quietStretch(list, addDays(MON, -28), MON, NOW, rest);
    expect(q).toMatchObject({ start: 12, end: 15, empty: 20, of: 20 });
    expect(quietStretch(list.slice(0, 10), addDays(MON, -28), MON, NOW, rest)).toBeNull();
  });
});

describe('rhythms and goals', () => {
  it('reports an interrupted routine only when the days since were being tracked', () => {
    const run = (d: number): Entry[] => (((d % 7) + 7) % 7) % 2 === 0 && d < -12 ? [entry({ title: 'Run', categoryId: 'cat-exercise', start: at(d, 7), end: at(d, 7, 40) })] : [];
    const e = history(8, run);
    const stats = activityHistory(e, cats, NOW, rest);
    expect(detectRhythms(stats, NOW, 6).find((r) => r.stat.name === 'Run')?.status).toBe('interrupted');
    expect(detectRhythms(stats, NOW, 2).find((r) => r.stat.name === 'Run')?.status).not.toBe('interrupted');
  });
  it('measures a weekly goal over completed weeks, skipping weeks that were barely tracked', () => {
    const e: Entry[] = [];
    for (let w = 1; w <= 6; w++) {
      if (w === 3) continue; // away: nothing tracked that week
      for (let d = 0; d < 5; d++) e.push(entry({ title: 'Work', start: at(-7 * w + d, 9), end: at(-7 * w + d, 10) }));
      e.push(entry({ categoryId: 'cat-learning', title: 'Spanish', start: at(-7 * w + 1, 19), end: at(-7 * w + 1, 20, 30) }));
    }
    const a = goalAttention(goal({}), e, NOW);
    expect(a.periods).toHaveLength(5);
    expect(a.skipped).toBe(1);
    expect(a.hits).toBe(0);
    expect(a.median).toBe(1.5);
    expect(realisticTarget(a)).toBe(2);
    expect(realisticTarget({ ...a, periods: a.periods.slice(0, 2) })).toBeNull();
  });
  it('does not count weeks before the goal existed', () => {
    const e = history(6);
    const a = goalAttention(goal({ createdAt: at(-8, 9) }), e, NOW);
    expect(a.periods.length).toBeLessThanOrEqual(2);
  });
  it('sees when a goal got all its time on one day', () => {
    const e = [entry({ categoryId: 'cat-learning', start: at(-6, 9), end: at(-6, 13) }), ...history(2)];
    const a = goalAttention(goal({ amount: 6 }), e, NOW);
    expect(a.burst).toBe(1);
  });
});

describe('the insight engine', () => {
  const base = (entries: Entry[], goals: Goal[] = []): InsightContext => ({ entries, tasks: [], goals, projects: [], categories: cats, g: 'week', range: rangeOf('week', NOW), now: NOW });
  it('says there is too little history instead of guessing', () => {
    const a = analyze(base([entry({ start: at(0, 9), end: at(0, 10) }), entry({ start: at(1, 9), end: at(1, 10) })]));
    expect(a.sufficiency).toMatchObject({ trackedDays: 2, level: 'thin' });
    expect(a.insights).toEqual([]);
    expect(analyze(base([])).sufficiency.level).toBe('none');
  });
  it('finds consistency, goal and timing insights from a realistic history, each with its evidence', () => {
    // Eight weeks of weekday work; Spanish only on Tuesdays until recently, when it moves to most days.
    const e = history(8, (d) => {
      const dow = ((d % 7) + 7) % 7;
      const w = Math.floor(d / 7);
      const spanish = w < 0 ? dow === 1 : dow < 4;
      return spanish ? [entry({ categoryId: 'cat-learning', title: 'Spanish', start: at(d, 19), end: at(d, 19, 40) })] : [];
    });
    const a = analyze(base(e, [goal({ amount: 5 })]));
    expect(a.sufficiency.level).toBe('ok');
    const ids = a.insights.map((i) => i.id);
    expect(ids.some((i) => i.startsWith('consistent-'))).toBe(true);
    expect(ids).toContain('focus');
    expect(ids.some((i) => i.startsWith('goal-miss-'))).toBe(true);
    for (const i of a.insights) {
      expect(i.observed.length).toBeGreaterThan(10);
      expect(i.why.length).toBeGreaterThan(10);
      expect(i.evidence.length).toBeGreaterThan(0);
      expect(`${i.observed}${i.why}${i.suggestion ?? ''}${i.evidence.map((x) => x.value).join()}`).not.toMatch(/NaN|undefined|Infinity|\{\w+\}/);
    }
    expect(a.insights.length).toBeLessThanOrEqual(8);
    // Same input, same output.
    expect(analyze(base(e, [goal({ amount: 5 })])).insights.map((i) => i.id)).toEqual(ids);
  });
  it('does not call a missed target a pattern from only a few weeks', () => {
    const a = analyze(base(history(3), [goal({ amount: 5, createdAt: at(-28, 9) })]));
    expect(a.insights.some((i) => i.id.startsWith('goal-miss-'))).toBe(false);
  });
  it('keeps no more than two insights in a row from one area', () => {
    const mk = (id: string, area: Insight['area'], weight: number): Insight => ({ id, area, tone: 'neutral', observed: id, why: id, evidence: [], tentative: false, weight, links: [] });
    const out = diversify([mk('a', 'goals', 90), mk('b', 'goals', 88), mk('c', 'goals', 86), mk('d', 'habits', 60), mk('e', 'patterns', 50)]);
    expect(out.slice(0, 3).map((i) => i.id)).toEqual(['a', 'b', 'd']);
  });
  it('analyses a past or future period without errors', () => {
    const e = history(8);
    const old = analyze({ ...base(e), range: shiftRange('week', rangeOf('week', NOW), -3) });
    expect(old.cur.total).toBeGreaterThan(0);
    const future = analyze({ ...base(e), range: shiftRange('week', rangeOf('week', NOW), 2) });
    expect(future.cur.total).toBe(0);
  });
  it('handles an open timer and an overlapping entry without producing nonsense', () => {
    const e = [...history(4), entry({ start: NOW - HOUR, end: null }), entry({ start: at(1, 10), end: at(1, 11) })];
    const a = analyze(base(e));
    expect(a.quality.open).toHaveLength(1);
    expect(a.quality.overlapMs).toBeGreaterThanOrEqual(HOUR);
  });
});

describe('time distribution', () => {
  const labels = { noProject: 'No project', noTask: 'No task', untitled: 'No title' };
  const input = (entries: Entry[]) => ({
    entries, tasks: [], projects: [], from: MON, to: addDays(MON, 7), now: NOW, isRest: (e: Entry) => e.title === 'Sleep',
    resolve: activityResolver(cats), categoryName: (id: string | null) => id ?? 'none', labels,
  });
  const list = [
    entry({ title: 'Pdf reader', start: at(0, 9), end: at(0, 11) }),
    entry({ title: 'Pdf reader', start: at(1, 9), end: at(1, 10) }),
    entry({ title: '', start: at(1, 12), end: at(1, 13) }),
    entry({ title: 'Walk', categoryId: 'cat-exercise', start: at(2, 18), end: at(2, 18, 30) }),
    entry({ title: 'Sleep', categoryId: null, start: at(2, 23), end: at(3, 7) }),
  ];
  it('adds up to the same waking total however it is grouped, leaving rest out', async () => {
    const { distribution } = await import('../src/core/distribution');
    for (const by of ['category', 'activity', 'project', 'task'] as const) {
      const r = distribution(by, input(list));
      expect(r.awake).toBe(4.5 * HOUR);
      expect(r.rows.reduce((n, x) => n + x.ms, 0)).toBe(4.5 * HOUR);
    }
  });
  it('shows what belongs to no project or task as its own row, and drills categories into activities', async () => {
    const { distribution, isInformative } = await import('../src/core/distribution');
    const p = distribution('project', input(list));
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({ kind: 'none', label: 'No project' });
    expect(isInformative(p.rows)).toBe(false);
    const c = distribution('category', input(list));
    const work = c.rows.find((r) => r.categoryId === 'cat-work')!;
    expect(work.children.map((x) => [x.label, x.ms])).toEqual([['Pdf reader', 3 * HOUR], ['No title', HOUR]]);
    expect(work.entries[0].start).toBeGreaterThan(work.entries[1].start);
  });
});

describe('usual figures and partly tracked history', () => {
  it('does not treat a period that began before tracking started as a usual one', () => {
    // Tracking starts on the Wednesday of two weeks ago: that week is only partly covered, the one after is whole.
    const e = history(2).filter((x) => x.start >= at(-12, 0));
    expect(personalBaseline(e, 'week', rangeOf('week', NOW), NOW, rest)).toBeNull();
    const more = history(4).filter((x) => x.start >= at(-26, 0));
    expect(personalBaseline(more, 'week', rangeOf('week', NOW), NOW, rest)?.used).toBe(3);
  });
});
