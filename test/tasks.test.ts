import { describe, expect, it } from 'vitest';
import { seedCategories } from '../src/core/schema';
import { Store, emptySnapshot, mergeSnapshots } from '../src/core/state';
import {
  addDaysKey, dayKey, dayLoad, fmtClock, fmtPlanDay, fromDayKey, inboxTasks, makeTask, nextInstance, nextOrder, nextRepeatDay,
  overdueTasks, parseMinutes, parseTask, reorder, spentByTask, taskHint, taskWindow, tasksOn,
} from '../src/core/tasks';
import { planFindings, planStats } from '../src/core/planstats';
import { cleanProject, makeProject, matchProject, projectStats, sortProjects, timeByProject } from '../src/core/projects';
import { HOUR, MIN } from '../src/core/time';
import type { Entry, Project, Task } from '../src/core/types';

// Sunday evening, 29 November 2026. Tomorrow is Monday the 30th.
const NOW = new Date(2026, 10, 29, 20, 0, 0).getTime();
const DAY_MS = 24 * HOUR;
const CATS = Object.values(seedCategories(NOW));

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  ...makeTask(id, { title: id }, 1, NOW),
  ...extra,
});

describe('day keys', () => {
  it('round-trips and steps across month, year and daylight-saving boundaries', () => {
    expect(dayKey(fromDayKey('2026-11-29'))).toBe('2026-11-29');
    expect(addDaysKey('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysKey('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDaysKey('2026-10-24', 2)).toBe('2026-10-26');
  });

  it('names days the way people say them', () => {
    expect(fmtPlanDay('2026-11-29', NOW)).toBe('Today');
    expect(fmtPlanDay('2026-11-30', NOW)).toBe('Tomorrow');
    expect(fmtPlanDay('2026-11-28', NOW)).toBe('Yesterday');
    expect(fmtPlanDay(null, NOW)).toBe('Inbox');
  });
});

describe('writing a task in one line', () => {
  it('reads day, estimate, priority and tags, and keeps the rest as the title', () => {
    const p = parseTask('Call dentist tomorrow 30m !high #health', CATS, NOW);
    expect(p.title).toBe('Call dentist');
    expect(p.day).toBe('2026-11-30');
    expect(p.estimate).toBe(30);
    expect(p.priority).toBe(2);
    expect(p.tags).toEqual(['health']);
    expect(p.dayGiven).toBe(true);
  });

  it('understands hours and minutes together, and a weekday', () => {
    const p = parseTask('Write report friday 1h30m', CATS, NOW);
    expect(p.title).toBe('Write report');
    expect(p.estimate).toBe(90);
    expect(p.day).toBe('2026-12-04');
  });

  it('uses the screen’s day when the text names none, and the text when it does', () => {
    expect(parseTask('Buy milk', CATS, NOW, '2026-12-02').day).toBe('2026-12-02');
    expect(parseTask('Buy milk', CATS, NOW, '2026-12-02').dayGiven).toBe(false);
    expect(parseTask('Buy milk today', CATS, NOW, '2026-12-02').day).toBe('2026-11-29');
  });

  it('sends “someday” to the inbox even when a day is selected', () => {
    const p = parseTask('someday learn guitar', CATS, NOW, '2026-12-02');
    expect(p.day).toBeNull();
    expect(p.dayGiven).toBe(true);
    expect(p.title).toBe('learn guitar');
  });

  it('never reads a weekday as today: a bare name means the next one', () => {
    expect(parseTask('review sunday', CATS, NOW).day).toBe('2026-12-06');
    expect(parseTask('review this sunday', CATS, NOW).day).toBe('2026-11-29');
    expect(parseTask('next week plan', CATS, NOW).day).toBe('2026-11-30');
  });

  it('does not mistake ordinary words for weekdays', () => {
    const p = parseTask('Buy sun cream', CATS, NOW);
    expect(p.title).toBe('Buy sun cream');
    expect(p.dayGiven).toBe(false);
  });

  it('reads dates, rolling to next year when the date has passed', () => {
    expect(parseTask('pay rent dec 1', CATS, NOW).day).toBe('2026-12-01');
    expect(parseTask('renew passport jan 5', CATS, NOW).day).toBe('2027-01-05');
    expect(parseTask('file taxes 2027-04-15', CATS, NOW).day).toBe('2027-04-15');
    expect(parseTask('follow up in 3 days', CATS, NOW).day).toBe('2026-12-02');
  });

  it('reads repeats, and a repeating task with no day starts today', () => {
    const daily = parseTask('water plants every day', CATS, NOW);
    expect(daily.repeat).toBe('daily');
    expect(daily.day).toBe('2026-11-29');
    expect(daily.title).toBe('water plants');
    const weekly = parseTask('standup every monday', CATS, NOW);
    expect(weekly.repeat).toBe('weekly');
    expect(weekly.day).toBe('2026-11-30');
  });

  it('finds a category by @name', () => {
    const p = parseTask('Draft proposal @work 2h', CATS, NOW);
    expect(p.categoryId).toBe('cat-work');
    expect(p.estimate).toBe(120);
    expect(p.title).toBe('Draft proposal');
  });

  it('does not read a unit that runs into a word', () => {
    expect(parseTask('Prep 10 meetings', CATS, NOW).estimate).toBeNull();
    expect(parseTask('Prep 10 meetings', CATS, NOW).title).toBe('Prep 10 meetings');
    expect(parseTask('Email 2 hrs', CATS, NOW).estimate).toBe(120);
  });

  it('reads short durations and ignores one that makes no sense', () => {
    expect(parseTask('Read chapter 5 m', CATS, NOW).estimate).toBe(5);
    expect(parseTask('Call 0m', CATS, NOW).estimate).toBeNull();
  });
});

describe('typed estimates', () => {
  it('reads minutes, hours and both together', () => {
    expect(parseMinutes('45')).toBe(45);
    expect(parseMinutes('1.5h')).toBe(90);
    expect(parseMinutes('1h 20m')).toBe(80);
    expect(parseMinutes('1h30m')).toBe(90);
    expect(parseMinutes('')).toBeNull();
    expect(parseMinutes('soon')).toBeNull();
    expect(parseMinutes('0')).toBeNull();
  });
});

describe('planned time of day', () => {
  const at = (text: string) => parseTask(text, CATS, NOW);
  it('reads am/pm times, with or without “at”', () => {
    expect(at('Dentist 3pm').at).toBe('15:00');
    expect(at('Dentist at 3:30 pm').at).toBe('15:30');
    expect(at('Standup 9am').at).toBe('09:00');
    expect(at('Lunch 12pm').at).toBe('12:00');
    expect(at('Midnight call 12am').at).toBe('00:00');
    expect(at('Dentist at 3pm').title).toBe('Dentist');
  });
  it('reads 24-hour times and a bare hour after “at”', () => {
    expect(at('Gym 18:30').at).toBe('18:30');
    expect(at('Review at 14:00').at).toBe('14:00');
    expect(at('Call at 9').at).toBe('09:00');
    expect(at('Call at 3').at).toBe('15:00');
  });
  it('reads a range as a start time and a length', () => {
    const a = at('Workshop 3-4:30pm');
    expect(a.at).toBe('15:00');
    expect(a.estimate).toBe(90);
    expect(at('Meeting 11am-12pm').estimate).toBe(60);
    expect(at('Planning 9:00-10:30').estimate).toBe(90);
    expect(at('Block 11-1pm').at).toBe('11:00');
    expect(at('Block 11-1pm').estimate).toBe(120);
  });
  it('lets an explicit length win over a range, and combines with day and priority', () => {
    expect(at('Workshop 3-4pm 45m').estimate).toBe(45);
    const p = at('Call dentist tomorrow 3pm 30m !high');
    expect([p.title, p.day, p.at, p.estimate, p.priority]).toEqual(['Call dentist', '2026-11-30', '15:00', 30, 2]);
  });
  it('leaves dates and plain numbers alone', () => {
    expect(at('file taxes 2027-04-15').at).toBeUndefined();
    expect(at('Read chapter 12').at).toBeUndefined();
    expect(at('pay rent dec 1').at).toBeUndefined();
  });
  it('orders a day by time first, then by arrangement', () => {
    const list = [
      task('free', { day: '2026-11-30', order: 1 }),
      task('late', { day: '2026-11-30', order: 2, at: '16:00' }),
      task('early', { day: '2026-11-30', order: 3, at: '08:30' }),
    ];
    expect(tasksOn(list, '2026-11-30').open.map((t) => t.id)).toEqual(['early', 'late', 'free']);
  });
  it('knows when a timed task starts and ends', () => {
    const w = taskWindow(task('t', { day: '2026-11-30', at: '15:00', estimate: 45 }))!;
    expect(w.start).toBe(new Date(2026, 10, 30, 15, 0).getTime());
    expect(w.end - w.start).toBe(45 * MIN);
    expect(taskWindow(task('n', { day: '2026-11-30' }))).toBeNull();
    expect(fmtClock('15:30').length).toBeGreaterThan(3);
  });
  it('drops an invalid time when cleaning', () => {
    expect(makeTask('x', { title: 'x', at: '25:99' }, 1, NOW).at).toBeUndefined();
    expect(makeTask('x', { title: 'x', at: '09:05' }, 1, NOW).at).toBe('09:05');
  });
});

describe('planning a day', () => {
  it('orders open tasks by position and puts finished ones after them', () => {
    const list = [
      task('b', { day: '2026-11-30', order: 2 }),
      task('a', { day: '2026-11-30', order: 1 }),
      task('c', { day: '2026-11-30', order: 3, done: true, doneAt: 5 }),
      task('x', { day: '2026-12-01' }),
    ];
    const { open, done } = tasksOn(list, '2026-11-30');
    expect(open.map((t) => t.id)).toEqual(['a', 'b']);
    expect(done.map((t) => t.id)).toEqual(['c']);
  });

  it('measures load against capacity and flags a day that holds too much', () => {
    const list = [
      task('a', { day: '2026-11-30', estimate: 120 }),
      task('b', { day: '2026-11-30', estimate: 180, done: true }),
      task('c', { day: '2026-11-30' }),
    ];
    const l = dayLoad(list, '2026-11-30', 6 * 60);
    expect(l.planned).toBe(300);
    expect(l.doneMin).toBe(180);
    expect(l.openMin).toBe(120);
    expect(l.unestimated).toBe(1);
    expect(l.over).toBe(false);
    expect(l.free).toBe(60);
    const full = dayLoad([...list, task('d', { day: '2026-11-30', estimate: 120 })], '2026-11-30', 6 * 60);
    expect(full.over).toBe(true);
    expect(full.free).toBe(0);
  });

  it('finds what slipped from earlier days and what was never scheduled', () => {
    const list = [
      task('old', { day: '2026-11-27' }),
      task('older', { day: '2026-11-25' }),
      task('finished', { day: '2026-11-26', done: true }),
      task('today', { day: '2026-11-29' }),
      task('someday', { day: null }),
      task('gone', { day: '2026-11-20', deleted: true }),
    ];
    expect(overdueTasks(list, '2026-11-29').map((t) => t.id)).toEqual(['older', 'old']);
    expect(inboxTasks(list).map((t) => t.id)).toEqual(['someday']);
  });

  it('moves one task and renumbers only what changed', () => {
    const list = ['a', 'b', 'c', 'd'].map((id, i) => task(id, { order: i + 1 }));
    expect(reorder(list, 'd', 0).map((t) => `${t.id}:${t.order}`)).toEqual(['d:1', 'a:2', 'b:3', 'c:4']);
    expect(reorder(list, 'b', 2).map((t) => `${t.id}:${t.order}`)).toEqual(['c:2', 'b:3']);
    expect(reorder(list, 'a', 0)).toEqual([]);
    expect(nextOrder(list)).toBe(5);
    expect(nextOrder([])).toBe(1);
  });
});

describe('repeating tasks', () => {
  it('comes back on the next day of its rhythm', () => {
    expect(nextRepeatDay('2026-11-29', 'daily', '2026-11-29')).toBe('2026-11-30');
    expect(nextRepeatDay('2026-12-04', 'weekdays', '2026-12-04')).toBe('2026-12-07');
    expect(nextRepeatDay('2026-11-30', 'weekly', '2026-11-30')).toBe('2026-12-07');
    expect(nextRepeatDay('2027-01-31', 'monthly', '2027-01-31')).toBe('2027-02-28');
  });

  it('keeps its rhythm when finished late, and when finished early', () => {
    expect(nextRepeatDay('2026-11-23', 'weekly', '2026-11-25')).toBe('2026-11-30');
    expect(nextRepeatDay('2026-11-30', 'daily', '2026-11-29')).toBe('2026-12-01');
  });

  it('makes a fresh copy with its steps cleared, keeping its time of day', () => {
    const t = task('rep', {
      day: '2026-11-29', repeat: 'daily', at: '08:00', done: true, doneAt: NOW, carried: 2,
      subtasks: [{ id: 's', text: 'step', done: true }],
    });
    const next = nextInstance(t, 'copy', '2026-11-29', 4, NOW)!;
    expect(next.id).toBe('copy');
    expect(next.day).toBe('2026-11-30');
    expect(next.at).toBe('08:00');
    expect(next.done).toBe(false);
    expect(next.subtasks[0].done).toBe(false);
    expect(next.carried).toBe(0);
    expect(next.order).toBe(4);
    expect(nextInstance(task('once'), 'x', '2026-11-29', 1, NOW)).toBeNull();
  });
});

describe('time spent', () => {
  it('adds up the time of every entry started from a task', () => {
    const e = (id: string, taskId: string | undefined, mins: number): Entry => ({
      id, title: id, categoryId: null, tags: [], start: NOW - HOUR, end: NOW - HOUR + mins * MIN, pauses: [], data: {}, note: '',
      source: 'timer', ...(taskId ? { taskId } : {}), createdAt: NOW, updatedAt: NOW,
    });
    const spent = spentByTask([e('1', 't1', 25), e('2', 't1', 20), e('3', 't2', 10), e('4', undefined, 99)], NOW);
    expect(spent.get('t1')).toBe(45 * MIN);
    expect(spent.get('t2')).toBe(10 * MIN);
    expect(spent.size).toBe(2);
  });
});

describe('what earlier tasks suggest', () => {
  it('uses the median time it really took, rounded to five minutes', () => {
    const past = [
      task('a', { title: 'Weekly review', done: true, estimate: 30 }),
      task('b', { title: 'weekly  review', done: true, estimate: 30 }),
      task('c', { title: 'Weekly review', done: true, estimate: 30 }),
    ];
    const spent = new Map([['a', 41 * MIN], ['b', 52 * MIN], ['c', 47 * MIN]]);
    expect(taskHint('Weekly review', past, spent)).toEqual({ estimate: 45, categoryId: null, runs: 3 });
  });
  it('falls back to the last estimate and remembers the category', () => {
    const past = [task('a', { title: 'Pay rent', estimate: 10, categoryId: 'cat-home' })];
    expect(taskHint('Pay rent', past, new Map())).toEqual({ estimate: 10, categoryId: 'cat-home', runs: 1 });
    expect(taskHint('Something new', past, new Map())).toBeNull();
    expect(taskHint('ab', past, new Map())).toBeNull();
  });
});

describe('how the plan went', () => {
  const e = (id: string, taskId: string | undefined, mins: number, startMs: number): Entry => ({
    id, title: id, categoryId: null, tags: [], start: startMs, end: startMs + mins * MIN, pauses: [], data: {}, note: '',
    source: 'timer', ...(taskId ? { taskId } : {}), createdAt: NOW, updatedAt: NOW,
  });
  const from = new Date(2026, 10, 23).getTime();
  const to = new Date(2026, 10, 30).getTime();
  const day = (n: number) => `2026-11-${23 + n}`;
  const t = (id: string, n: number, extra: Partial<Task> = {}) => task(id, { day: day(n), ...extra });

  it('counts what was finished and compares estimates with real time', () => {
    const tasks = [t('a', 0, { done: true, estimate: 60 }), t('b', 1, { done: true, estimate: 30 }), t('c', 2, { estimate: 30 }), t('d', 3), t('later', 8)];
    const entries = [e('1', 'a', 90, from + 9 * HOUR), e('2', 'b', 45, from + DAY_MS + 9 * HOUR), e('3', undefined, 45, from + 2 * DAY_MS + 9 * HOUR)];
    const s = planStats(tasks, entries, from, to, NOW);
    expect(s.planned).toBe(4);
    expect(s.done).toBe(2);
    expect(s.rate).toBe(0.5);
    expect(s.estimated).toBe(90);
    expect(s.spent).toBe(135);
    expect(s.accuracy).toBe(1.5);
    expect(s.onPlan).toBe(135 * MIN);
    expect(s.tracked).toBe(180 * MIN);
    expect(s.overruns.map((o) => o.task.id)).toEqual(['a', 'b']);
  });

  it('does not count days that have not started, and says nothing without data', () => {
    const tasks = [t('a', 0), task('future', { day: '2026-12-05' })];
    const s = planStats(tasks, [], from, new Date(2026, 11, 7).getTime(), NOW);
    expect(s.planned).toBe(1);
    expect(s.accuracy).toBeNull();
    expect(planFindings(s, null, 'last week', (m) => `${m}m`)).toEqual([]);
  });

  it('writes plain advice from the numbers', () => {
    const tasks = [t('a', 0, { done: true, estimate: 60 }), t('b', 1, { done: true, estimate: 60, carried: 3 }), t('c', 2), t('d', 3), t('e', 4)];
    const entries = [e('1', 'a', 90, from + 9 * HOUR), e('2', 'b', 90, from + DAY_MS + 9 * HOUR)];
    const f = planFindings(planStats(tasks, entries, from, to, NOW), null, 'last week', (m) => `${m}m`);
    const ids = f.map((x) => x.id);
    expect(ids).toContain('load');
    expect(ids).toContain('acc');
    expect(ids).toContain('slip-b');
    expect(f.find((x) => x.id === 'acc')!.text).toContain('50%');
  });
});

describe('tasks in the store', () => {
  it('saves, edits and soft-deletes, with the stamp always moving forward', () => {
    const s = new Store(emptySnapshot(NOW));
    const a = s.saveTask(makeTask('t1', { title: 'One' }, 1, NOW), NOW);
    const b = s.saveTask({ ...a, title: 'One!' }, NOW);
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt);
    expect(s.tasks()).toHaveLength(1);
    s.removeTask('t1', NOW + 5);
    expect(s.tasks()).toHaveLength(0);
    expect(s.snap.tasks.t1.deleted).toBe(true);
  });

  it('saves several tasks as one change', () => {
    const s = new Store(emptySnapshot(NOW));
    let changes = 0;
    s.subscribe(() => changes++);
    s.saveTasks([makeTask('a', { title: 'A' }, 1, NOW), makeTask('b', { title: 'B' }, 2, NOW)], NOW);
    expect(s.tasks()).toHaveLength(2);
    expect(changes).toBe(1);
  });

  it('merges by last write and reports local tasks that must be pushed', () => {
    const s = new Store(emptySnapshot(NOW));
    s.saveTask(makeTask('mine', { title: 'Mine' }, 1, NOW), NOW + 100);
    const remote = { ...s.snap.tasks.mine, title: 'Theirs', updatedAt: NOW + 50 };
    const r1 = mergeSnapshots(s.snap, { tasks: { mine: remote } }, NOW + 200);
    expect(r1.merged.tasks.mine.title).toBe('Mine');
    expect(r1.push.categories).toBe(true);
    const newer = { ...remote, updatedAt: NOW + 500 };
    const r2 = mergeSnapshots(s.snap, { tasks: { mine: newer } }, NOW + 600);
    expect(r2.merged.tasks.mine.title).toBe('Theirs');
  });

  it('accepts an older snapshot that has no tasks at all', () => {
    const s = new Store(emptySnapshot(NOW));
    const legacy = { ...s.snap } as Partial<typeof s.snap>;
    delete legacy.tasks;
    const r = mergeSnapshots(s.snap, legacy, NOW);
    expect(r.merged.tasks).toEqual({});
  });
});

describe('projects', () => {
  const P = (id: string, name: string, extra: Partial<Project> = {}) => makeProject(id, name, 1, NOW, extra);
  const projects = [P('a', 'Website relaunch'), P('b', 'Wedding plans'), P('c', 'Website copy', { status: 'done' })];
  const entry = (id: string, mins: number, extra: Partial<Entry> = {}): Entry => ({
    id, title: id, categoryId: null, tags: [], start: NOW - 3 * HOUR, end: NOW - 3 * HOUR + mins * MIN, pauses: [], data: {}, note: '',
    source: 'timer', createdAt: NOW, updatedAt: NOW, ...extra,
  });

  it('needs only a name, and cleans up the rest', () => {
    const p = P('x', '  Big   idea ');
    expect(p.name).toBe('Big idea');
    expect(p.status).toBe('active');
    expect(p.due).toBeUndefined();
    expect(cleanProject({ ...p, due: 'soon', budget: -5 }).due).toBeUndefined();
    expect(cleanProject({ ...p, due: '2026-12-31', budget: 600 })).toMatchObject({ due: '2026-12-31', budget: 600 });
  });

  it('finds the project a typed name means', () => {
    expect(matchProject('wedding', projects)?.id).toBe('b');
    expect(matchProject('Website relaunch', projects)?.id).toBe('a');
    expect(matchProject('relaunch', projects)?.id).toBe('a');
    // Two projects start with "web": the unfinished one wins over the finished one.
    expect(matchProject('web', projects)?.id).toBe('a');
    expect(matchProject('nothing', projects)).toBeNull();
    expect(matchProject('', projects)).toBeNull();
  });

  it('links a task with +project, and offers to create one that does not exist yet', () => {
    const hit = parseTask('Draft homepage +relaunch tomorrow 2h', CATS, NOW, null, projects);
    expect([hit.title, hit.projectId, hit.day, hit.estimate]).toEqual(['Draft homepage', 'a', '2026-11-30', 120]);
    const fresh = parseTask('Book venue +"Summer trip"', CATS, NOW, null, projects);
    expect([fresh.title, fresh.projectId, fresh.newProject]).toEqual(['Book venue', null, 'Summer trip']);
    expect(parseTask('Plain task', CATS, NOW, null, projects).projectId).toBeNull();
  });

  it('adds up progress and time from linked tasks and entries, without double counting', () => {
    const tasks = [
      task('t1', { projectId: 'a', done: true, doneAt: NOW - HOUR }), task('t2', { projectId: 'a', day: '2026-11-30' }),
      task('t3', { projectId: 'a', day: null }), task('other', { projectId: 'b' }),
    ];
    const entries = [
      entry('e1', 60, { taskId: 't1' }), entry('e2', 30, { projectId: 'a' }), entry('e3', 20, { taskId: 't2', projectId: 'a' }),
      entry('e4', 99, { taskId: 'other' }),
    ];
    const s = projectStats(projects[0], tasks, entries, '2026-11-29', NOW);
    expect([s.total, s.done, s.open, s.unplanned]).toEqual([3, 1, 2, 1]);
    expect(s.spent).toBe(110 * MIN);
    expect(s.progress).toBeCloseTo(1 / 3, 5);
    expect(s.next?.id).toBe('t2');
    expect(s.health).toBe('on-track');
    expect(timeByProject(entries, tasks, NOW - DAY_MS, NOW + DAY_MS, NOW).get('b')).toBe(99 * MIN);
  });

  it('reads the health of a project from its due day and activity', () => {
    const open = [task('t', { projectId: 'a', day: null })];
    const stat = (p: Project, ts = open) => projectStats(p, ts.map((t) => ({ ...t, projectId: p.id })), [], '2026-11-29', NOW).health;
    expect(stat(P('n', 'n'), [])).toBe('new');
    expect(stat(P('o', 'o', { due: '2026-11-20' }))).toBe('overdue');
    expect(stat(P('r', 'r', { due: '2026-12-02' }))).toBe('at-risk');
    expect(stat(P('f', 'f', { due: '2027-03-01' }))).toBe('on-track');
    expect(stat(P('p', 'p', { status: 'paused' }))).toBe('paused');
    expect(stat(P('d', 'd', { status: 'done' }))).toBe('done');
    const old = makeProject('q', 'q', 1, NOW - 40 * DAY_MS);
    expect(projectStats(old, open.map((t) => ({ ...t, projectId: 'q' })), [], '2026-11-29', NOW).health).toBe('idle');
  });

  it('lists unfinished projects first, then paused, then done', () => {
    const list = [P('d', 'D', { status: 'done', doneAt: 5 }), P('p', 'P', { status: 'paused' }), P('a2', 'A2', { order: 2 }), P('a1', 'A1', { order: 1 })];
    expect(sortProjects(list).map((x) => x.id)).toEqual(['a1', 'a2', 'p', 'd']);
  });

  it('syncs projects through merge like everything else', () => {
    const st = new Store(emptySnapshot(NOW));
    st.saveProject(P('mine', 'Mine'), NOW + 10);
    expect(st.projects()).toHaveLength(1);
    const remote = { ...st.snap.projects.mine, name: 'Theirs', updatedAt: NOW + 900 };
    expect(mergeSnapshots(st.snap, { projects: { mine: remote } }, NOW + 1000).merged.projects.mine.name).toBe('Theirs');
  });
});
