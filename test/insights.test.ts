import { describe, expect, it } from 'vitest';
import { amountIn, bestWindow, findings, outcomeProgress, periodStats, reportText, streak, timeGoalProgress, weekRange, weekStart } from '../src/core/insights';
import { seedCategories } from '../src/core/schema';
import { Store, emptySnapshot, mergeSnapshots } from '../src/core/state';
import { DAY, HOUR, MIN, addDays } from '../src/core/time';
import { threadKey } from '../src/core/threads';
import type { Entry, Goal } from '../src/core/types';

const cats = seedCategories(0);
const catMap = new Map(Object.entries(cats));
// Thursday 26 Nov 2026, 15:00 local. The week starts Monday 23 Nov.
const NOW = new Date(2026, 10, 26, 15, 0, 0).getTime();
const MON = new Date(2026, 10, 23).getTime();
const at = (dayOffset: number, h: number, m = 0) => addDays(MON, dayOffset) + h * HOUR + m * MIN;
const entry = (over: Partial<Entry>): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2), title: 'x', categoryId: 'cat-work', tags: [], start: at(0, 9), end: at(0, 10), pauses: [], data: {},
  note: '', source: 'timer', createdAt: NOW, updatedAt: NOW, ...over,
});
const goal = (over: Partial<Goal>): Goal => ({
  id: 'g1', kind: 'time', title: 'Learn', scope: { categoryId: 'cat-learning' }, metric: 'hours', amount: 5, period: 'week', milestones: [], status: 'active',
  createdAt: at(-14, 9), updatedAt: at(-14, 9), ...over,
});

describe('weeks', () => {
  it('start on Monday', () => {
    expect(weekStart(NOW)).toBe(MON);
    expect(weekRange(NOW)).toEqual({ from: MON, to: addDays(MON, 7) });
    expect(weekStart(addDays(MON, 6) + 23 * HOUR)).toBe(MON);
  });
});

describe('period stats', () => {
  const entries = [
    entry({ start: at(0, 9), end: at(0, 11), title: 'Pdf reader' }),
    entry({ start: at(1, 9), end: at(1, 10), title: 'Pdf reader' }),
    entry({ start: at(1, 14), end: at(1, 14, 5), title: 'Email', categoryId: 'cat-personal' }),
    entry({ start: at(2, 9), end: at(2, 12), categoryId: 'cat-learning', title: 'Spanish', pauses: [{ start: at(2, 10), end: at(2, 10, 30) }] }),
  ];
  const st = periodStats(entries, MON, addDays(MON, 7), NOW);
  it('adds up active time, excluding breaks', () => {
    expect(st.total).toBe(2 * HOUR + HOUR + 5 * MIN + 2.5 * HOUR);
    expect(st.breaks).toBe(30 * MIN);
    expect(st.sessions).toBe(4);
  });
  it('groups by category and by piece of work', () => {
    expect(st.byCategory[0]).toMatchObject({ categoryId: 'cat-work', ms: 3 * HOUR, sessions: 2 });
    expect(st.byWork[0]).toMatchObject({ title: 'Pdf reader', ms: 3 * HOUR, sessions: 2 });
    expect(st.byWork[0].key).toBe(threadKey('Pdf reader', 'cat-work'));
  });
  it('counts tracked and elapsed days', () => {
    expect(st.trackedDays).toBe(3);
    expect(st.elapsedDays).toBe(4);
    expect(st.days).toHaveLength(7);
    expect(st.days[0].ms).toBe(2 * HOUR);
  });
  it('knows the hour of day work happens in, and the longest stretch', () => {
    expect(st.hours[9]).toBe(3 * HOUR);
    expect(st.hours[10]).toBe(HOUR + 30 * MIN);
    expect(st.longest?.ms).toBe(2.5 * HOUR);
    expect(st.shortSessions).toBe(1);
  });
  it('counts an entry that crosses midnight on both days', () => {
    const night = entry({ start: at(0, 22), end: at(1, 2) });
    const s = periodStats([night], MON, addDays(MON, 7), NOW);
    expect(s.days[0].ms).toBe(2 * HOUR);
    expect(s.days[1].ms).toBe(2 * HOUR);
    expect(s.hours[22] + s.hours[23]).toBe(2 * HOUR);
  });
  it('finds the best three-hour window only with enough data', () => {
    expect(bestWindow(st.hours)?.start).toBe(9);
    expect(bestWindow(new Array(24).fill(0))).toBeNull();
  });
});

describe('findings', () => {
  it('stays quiet when there is hardly any data', () => {
    const f = findings(periodStats([], MON, addDays(MON, 7), NOW), null, catMap);
    expect(f).toHaveLength(1);
    expect(f[0].id).toBe('thin');
  });
  it('explains the top category, a rise against last week and the best window', () => {
    const now = [entry({ start: at(0, 9), end: at(0, 13) }), entry({ start: at(1, 9), end: at(1, 12) }), entry({ start: at(2, 9), end: at(2, 11), categoryId: 'cat-learning' })];
    const before = [entry({ start: at(-7, 9), end: at(-7, 11) }), entry({ start: at(-6, 9), end: at(-6, 10), categoryId: 'cat-learning' })];
    const f = findings(periodStats(now, MON, addDays(MON, 7), NOW), periodStats(before, addDays(MON, -7), MON, NOW), catMap);
    const text = f.map((x) => x.text).join(' | ');
    expect(text).toMatch(/Work took 78% of your tracked time/);
    expect(text).toMatch(/Up 6h/);
    expect(text).toMatch(/Work rose by 5h/);
    expect(text).toMatch(/between 09:00 and 12:00/);
    expect(f.length).toBeLessThanOrEqual(5);
  });
});

describe('time goals', () => {
  const entries = [
    entry({ categoryId: 'cat-learning', start: at(0, 9), end: at(0, 11) }),
    entry({ categoryId: 'cat-learning', start: at(2, 9), end: at(2, 10, 30) }),
    entry({ categoryId: 'cat-work', start: at(1, 9), end: at(1, 12) }),
    entry({ categoryId: 'cat-learning', start: at(-7, 9), end: at(-7, 15) }),
  ];
  it('measures hours inside the current week for its scope', () => {
    const p = timeGoalProgress(goal({}), entries, NOW);
    expect(p.amount).toBeCloseTo(3.5);
    expect(p.fraction).toBeCloseTo(0.7);
    expect(p.label).toBe('3h 30m of 5h');
    expect(p.remaining).toBe('1h 30m to go');
  });
  it('says whether you are ahead, on track or behind for how far into the week it is', () => {
    expect(timeGoalProgress(goal({ amount: 3 }), entries, NOW).pace).toBe('done');
    expect(timeGoalProgress(goal({ amount: 5 }), entries, NOW).pace).toBe('ahead');
    expect(timeGoalProgress(goal({ amount: 6 }), entries, NOW).pace).toBe('on-track');
    expect(timeGoalProgress(goal({ amount: 14 }), entries, NOW).pace).toBe('behind');
  });
  it('shows whether each of the last four weeks reached the target', () => {
    expect(timeGoalProgress(goal({ amount: 5 }), entries, NOW).history).toEqual([false, false, false, true]);
  });
  it('counts sessions and days instead of hours when asked', () => {
    expect(amountIn(entries, goal({ metric: 'sessions' }), MON, addDays(MON, 7), NOW)).toBe(2);
    expect(amountIn(entries, goal({ metric: 'days' }), MON, addDays(MON, 7), NOW)).toBe(2);
  });
  it('can look at a tag or one piece of work', () => {
    const tagged = [entry({ tags: ['deep'], start: at(0, 9), end: at(0, 10) }), entry({ start: at(1, 9), end: at(1, 10) })];
    expect(amountIn(tagged, goal({ scope: { tag: 'deep' } }), MON, addDays(MON, 7), NOW)).toBe(1);
    const th = [entry({ title: 'Pdf reader' }), entry({ title: 'Other', start: at(1, 9), end: at(1, 10) })];
    expect(amountIn(th, goal({ scope: { thread: threadKey('pdf reader', 'cat-work') } }), MON, addDays(MON, 7), NOW)).toBe(1);
  });
  it('ignores sample entries and deleted ones', () => {
    const junk = [entry({ source: 'sample', categoryId: 'cat-learning' }), entry({ deleted: true, categoryId: 'cat-learning' })];
    expect(amountIn(junk, goal({}), MON, addDays(MON, 7), NOW)).toBe(0);
  });
  it('daily goals look at today only', () => {
    const e = [entry({ categoryId: 'cat-learning', start: at(3, 9), end: at(3, 10) }), entry({ categoryId: 'cat-learning', start: at(2, 9), end: at(2, 10) })];
    expect(timeGoalProgress(goal({ period: 'day', amount: 1 }), e, NOW).pace).toBe('done');
  });
});

describe('outcome goals', () => {
  it('combines milestones, time spent since it was set, and the deadline', () => {
    const g = goal({
      kind: 'outcome', scope: { categoryId: 'cat-work' }, due: '2026-12-05', budgetHours: 10, createdAt: at(0, 8),
      milestones: [{ id: '1', text: 'Render pages', done: true }, { id: '2', text: 'Search', done: false }, { id: '3', text: 'Ship', done: false }],
    });
    const p = outcomeProgress(g, [entry({ start: at(0, 9), end: at(0, 14) }), entry({ start: at(-3, 9), end: at(-3, 14) })], NOW);
    expect(p.done).toBe(1);
    expect(p.total).toBe(3);
    expect(p.fraction).toBeCloseTo(1 / 3);
    expect(p.spentMs).toBe(5 * HOUR);
    expect(p.budgetFraction).toBeCloseTo(0.5);
    expect(p.daysLeft).toBe(9);
    expect(p.next).toBe('Search');
  });
  it('is overdue after the due date and complete when marked done', () => {
    expect(outcomeProgress(goal({ kind: 'outcome', due: '2026-11-20' }), [], NOW).daysLeft).toBe(-6);
    expect(outcomeProgress(goal({ kind: 'outcome', status: 'done' }), [], NOW).fraction).toBe(1);
  });
});

describe('streak', () => {
  it('counts consecutive tracked days up to today, or up to yesterday while today is empty', () => {
    const e = [entry({ start: at(1, 9), end: at(1, 10) }), entry({ start: at(2, 9), end: at(2, 10) }), entry({ start: at(3, 9), end: at(3, 10) })];
    expect(streak(e, NOW)).toBe(3);
    expect(streak(e.slice(0, 2), NOW)).toBe(2);
    expect(streak(e.slice(0, 1), NOW)).toBe(0);
    expect(streak([entry({ start: at(3, 9), end: at(3, 9, 5) })], NOW)).toBe(0);
  });
});

describe('storing goals and reflections', () => {
  it('saves, hides and merges the newest edit from either device', () => {
    const a = new Store(emptySnapshot(0));
    const saved = a.saveGoal(goal({ id: 'g9', updatedAt: 0 }), 1000);
    expect(a.goals()).toHaveLength(1);
    a.removeGoal('g9', 2000);
    expect(a.goals()).toHaveLength(0);
    a.saveReflection({ week: '2026-11-23', wentWell: 'Shipped', change: 'Sleep earlier' }, 3000);
    expect(a.reflection('2026-11-23')?.change).toBe('Sleep earlier');
    const remote = { goals: { g9: { ...saved, title: 'Remote edit', updatedAt: 5000 } }, reflections: { '2026-11-23': { week: '2026-11-23', wentWell: '', change: 'older', updatedAt: 10 } } };
    const r = mergeSnapshots(a.snap, remote, 6000);
    expect(r.merged.goals.g9.title).toBe('Remote edit');
    expect(r.merged.reflections['2026-11-23'].change).toBe('Sleep earlier');
    expect(r.push.categories).toBe(true);
  });
});

describe('report text', () => {
  it('writes a paste-anywhere summary', () => {
    const st = periodStats([entry({ start: at(0, 9), end: at(0, 12), title: 'Pdf reader' })], MON, addDays(MON, 7), NOW);
    const text = reportText({ title: 'Week in review', range: 'Nov 23 – 29', stats: st, prev: null, categories: catMap, finds: [], goalLines: ['Learning: 3h of 5h'], reflection: { wentWell: 'Focus', change: '' } });
    expect(text).toMatch(/Week in review · Nov 23 – 29/);
    expect(text).toMatch(/Tracked: 3h over 1 session/);
    expect(text).toMatch(/- Work: 3h \(100%\)/);
    expect(text).toMatch(/- Pdf reader: 3h/);
    expect(text).toMatch(/Learning: 3h of 5h/);
    expect(text).toMatch(/Went well: Focus/);
  });
});
void DAY;
