import { describe, expect, it } from 'vitest';
import { cleanEntry, planImport, toBackup } from '../src/core/backup';
import { toCsv } from '../src/core/export';
import { contextAt, groupByContext, primaryMs, secondaryMs, secondaryOutsidePrimaryMs, secondariesDuring } from '../src/core/sessions';
import { Store, emptySnapshot, mergeSnapshots, normalizeRunning } from '../src/core/state';
import { MIN, activeMs } from '../src/core/time';

const T = new Date(2026, 11, 8, 12, 0, 0).getTime();
const mk = () => new Store(emptySnapshot(T));

describe('contexts, primary and secondary activities', () => {
  it('Test 1: a café visit is one context and three sequential primary activities', () => {
    const s = mk();
    s.startContext({ title: 'Café' }, T);
    s.startEntry({ title: 'Socializing', categoryId: null }, T);
    s.startEntry({ title: 'Reading', categoryId: null }, T + 30 * MIN);
    s.startEntry({ title: 'Working', categoryId: null }, T + 70 * MIN);
    s.stopRunning(T + 120 * MIN);
    s.endContext(T + 120 * MIN);
    expect(s.contexts()).toHaveLength(1);
    const prim = s.entries();
    expect(prim.map((e) => [e.title, (e.end! - e.start) / MIN])).toEqual([['Socializing', 30], ['Reading', 40], ['Working', 50]]);
    const [g] = groupByContext(prim, s.contexts(), T, T + 120 * MIN, T + 120 * MIN);
    expect(g.parts.map((p) => p.ms / MIN)).toEqual([30, 40, 50]);
    expect(g.uncoveredMs).toBe(0);
    expect(primaryMs(prim, T, T + 120 * MIN, T + 120 * MIN)).toBe(120 * MIN); // the context did not add its two hours
  });

  it('Test 2: working an hour while socializing 30 minutes is one hour of time', () => {
    const s = mk();
    s.startEntry({ title: 'Working', categoryId: null }, T);
    s.startSecondary({ title: 'Socializing', categoryId: null }, T + 15 * MIN);
    s.stopSecondary(T + 45 * MIN);
    s.stopRunning(T + 60 * MIN);
    expect(s.entries()).toHaveLength(1);
    expect(primaryMs(s.entries(), T, T + 60 * MIN, T + 60 * MIN)).toBe(60 * MIN);
    expect(secondaryMs(s.secondaries(), T, T + 60 * MIN, T + 60 * MIN)).toBe(30 * MIN);
    expect(secondariesDuring(s.secondaries(), T, T + 60 * MIN, T + 60 * MIN)[0].ms).toBe(30 * MIN);
    expect(secondaryOutsidePrimaryMs(s.secondaries()[0], s.entries(), T + 60 * MIN)).toBe(0);
    expect(activeMs(s.entries()[0], T + 60 * MIN)).toBe(60 * MIN);
  });

  it('Test 3: leaving the café for home keeps Working running', () => {
    const s = mk();
    s.startContext({ title: 'Café' }, T);
    const w = s.startEntry({ title: 'Working', categoryId: null }, T);
    s.startContext({ title: 'Home' }, T + 90 * MIN);
    expect(s.running()?.id).toBe(w.id);
    expect(s.runningContext()?.title).toBe('Home');
    const cafe = s.contexts().find((c) => c.title === 'Café')!;
    expect(cafe.end).toBe(T + 90 * MIN);
    expect(contextAt(s.contexts(), T + 30 * MIN, T + 100 * MIN)?.title).toBe('Café');
    expect(contextAt(s.contexts(), T + 95 * MIN, T + 100 * MIN)?.title).toBe('Home');
  });

  it('Test 4: switching from Reading to Working keeps the café', () => {
    const s = mk();
    s.startContext({ title: 'Café' }, T);
    s.startEntry({ title: 'Reading', categoryId: null }, T);
    s.startEntry({ title: 'Working', categoryId: null }, T + 40 * MIN);
    expect(s.runningContext()?.title).toBe('Café');
    expect(s.runningContext()?.end).toBeNull();
    expect(s.running()?.title).toBe('Working');
  });

  it('ending a context does not stop the activity, and stopping the activity keeps the context', () => {
    const s = mk();
    s.startContext({ title: 'Office' }, T);
    s.startEntry({ title: 'Working', categoryId: null }, T);
    s.endContext(T + 30 * MIN);
    expect(s.running()?.title).toBe('Working');
    s.startContext({ title: 'Office' }, T + 31 * MIN);
    s.stopRunning(T + 60 * MIN);
    expect(s.runningContext()?.title).toBe('Office');
  });

  it('a secondary needs a primary beside it, ends with it, and only one runs at a time', () => {
    const s = mk();
    expect(s.startSecondary({ title: 'Podcast', categoryId: null }, T)).toBeUndefined();
    s.startEntry({ title: 'Running', categoryId: null }, T);
    s.startSecondary({ title: 'Podcast', categoryId: null }, T + 5 * MIN);
    s.startSecondary({ title: 'Call', categoryId: null }, T + 10 * MIN);
    expect(s.secondaries().filter((e) => e.end === null)).toHaveLength(1);
    expect(s.secondaries()[0].end).toBe(T + 10 * MIN);
    s.stopRunning(T + 20 * MIN);
    expect(s.runningSecondary()).toBeUndefined();
  });

  it('promoting a secondary ends the old primary at that moment and keeps the context', () => {
    const s = mk();
    s.startContext({ title: 'Café' }, T);
    s.startEntry({ title: 'Working', categoryId: null }, T);
    s.startSecondary({ title: 'Socializing', categoryId: null, taskId: 't9' }, T + 10 * MIN);
    const e = s.promoteSecondary(T + 30 * MIN)!;
    expect(s.running()?.id).toBe(e.id);
    expect(e.title).toBe('Socializing');
    expect(e.taskId).toBe('t9');
    expect(s.entries().find((x) => x.title === 'Working')?.end).toBe(T + 30 * MIN);
    expect(s.runningSecondary()).toBeUndefined();
    expect(s.secondaries()[0].end).toBe(T + 30 * MIN);
    expect(s.runningContext()?.title).toBe('Café');
  });

  it('starting a primary that is the same as the secondary finishes the secondary', () => {
    const s = mk();
    s.startEntry({ title: 'Working', categoryId: null }, T);
    s.startSecondary({ title: 'Reading', categoryId: null }, T + 5 * MIN);
    s.startEntry({ title: 'reading', categoryId: null }, T + 10 * MIN);
    expect(s.runningSecondary()).toBeUndefined();
  });

  it('merging two devices keeps one running entry of each kind', () => {
    const a = mk();
    a.startEntry({ title: 'A', categoryId: null }, T);
    a.startContext({ title: 'Café' }, T);
    const b = new Store(JSON.parse(JSON.stringify(emptySnapshot(T))));
    b.startEntry({ title: 'B', categoryId: null }, T + 5 * MIN);
    b.startContext({ title: 'Home' }, T + 5 * MIN);
    const m = mergeSnapshots(a.snap, b.snap, T + 10 * MIN).merged;
    const run = (k: string | undefined) => Object.values(m.entries).filter((e) => !e.deleted && e.kind === k && e.end === null);
    expect(run(undefined)).toHaveLength(1);
    expect(run('context')).toHaveLength(1);
    expect(run('context')[0].title).toBe('Home');
    const snap = JSON.parse(JSON.stringify(m));
    expect(normalizeRunning(snap, T)).toEqual([]);
  });

  it('contexts and secondaries stay out of entries() and every total', () => {
    const s = mk();
    s.startEntry({ title: 'Working', categoryId: null }, T);
    s.startContext({ title: 'Café' }, T);
    s.startSecondary({ title: 'Chat', categoryId: null }, T);
    expect(s.entries()).toHaveLength(1);
    expect(s.running()?.title).toBe('Working');
  });
});

describe('contexts in backup and export', () => {
  it('a backup keeps kind, and the spreadsheet marks it so sums stay right', () => {
    const s = mk();
    s.startContext({ title: 'Café' }, T);
    s.logEntry({ title: 'Working', categoryId: null, start: T, end: T + 60 * MIN }, T);
    s.logKind('secondary', { title: 'Chat', categoryId: null, start: T + 10 * MIN, end: T + 20 * MIN }, T);
    const back = JSON.parse(toBackup(s.snap, T));
    expect(back.entries.map((e: { kind?: string }) => e.kind ?? 'primary').sort()).toEqual(['context', 'primary', 'secondary']);
    expect(cleanEntry(back.entries.find((e: { kind?: string }) => e.kind === 'context'), T)?.kind).toBe('context');
    expect(toCsv(s.snap, T)).toMatch(/,kind\n/);
    expect(toCsv(s.snap, T).split('\n').filter((l) => /,secondary$/.test(l))).toHaveLength(1);
  });

  it('importing is not fooled by a secondary that starts with the same title and minute as a primary', () => {
    const s = mk();
    s.logEntry({ title: 'Reading', categoryId: null, start: T, end: T + 60 * MIN }, T);
    const other = mk();
    other.logKind('secondary', { title: 'Reading', categoryId: null, start: T, end: T + 20 * MIN }, T);
    const data = { kind: 'tempo-json' as const, entries: other.secondaries(), categories: [], tasks: [], projects: [], goals: [], reflections: [], skipped: 0 };
    const plan = planImport(s.snap, data, { updateNewer: false }, T);
    expect(plan.addEntries).toHaveLength(1);
    expect(plan.overlaps).toBe(0);
  });
});

import { clampKindSpan, recentContexts, suggestContext } from '../src/core/sessions';

describe('context suggestions and edits', () => {
  const day = (n: number, h: number, m = 0) => new Date(2026, 10, n, h, m).getTime();
  const ctx = (title: string, a: number, b: number) => { const s = mk(); return s.logKind('context', { title, categoryId: null, start: a, end: b }, a); };

  it('suggests the context usually active at this time of day, only after it happened on three days', () => {
    const past = [2, 3, 4].map((d) => ctx('Office', day(d, 9), day(d, 17)));
    const now = day(9, 11, 0); // Monday, same kind of day
    expect(suggestContext(past.slice(0, 2), now)).toBeNull();
    expect(suggestContext(past, now)).toEqual({ title: 'Office', days: 3 });
  });

  it('does not suggest when one is already running, or across weekday and weekend', () => {
    const past = [2, 3, 4].map((d) => ctx('Office', day(d, 9), day(d, 17)));
    const running = { ...ctx('Home', day(9, 8), day(9, 9)), end: null };
    expect(suggestContext([...past, running], day(9, 11))).toBeNull();
    expect(suggestContext(past, day(7, 11))).toBeNull(); // a Saturday
  });

  it('lists recent contexts most used first', () => {
    const list = [ctx('Café', day(2, 9), day(2, 10)), ctx('Office', day(3, 9), day(3, 10)), ctx('café', day(4, 9), day(4, 10))];
    expect(recentContexts(list)).toEqual(['Café', 'Office']);
  });

  it('edits stay at least a minute, end by now, and never overlap their own kind', () => {
    const a = ctx('Café', day(2, 9), day(2, 10));
    const b = ctx('Home', day(2, 10), day(2, 12));
    const now = day(2, 13);
    expect(clampKindSpan([a, b], b, day(2, 9, 30), day(2, 12), now)).toEqual({ start: day(2, 10), end: day(2, 12) });
    expect(clampKindSpan([a, b], a, day(2, 9), day(2, 11), now)).toEqual({ start: day(2, 9), end: day(2, 10) });
    expect(clampKindSpan([a, b], b, day(2, 12), day(2, 18), now)).toEqual({ start: day(2, 12), end: now });
    expect(clampKindSpan([a, b], b, day(2, 12), day(2, 12), now)).toBeNull();
    expect(clampKindSpan([a], a, day(2, 9), day(2, 18), now)?.end).toBe(now);
  });
});
