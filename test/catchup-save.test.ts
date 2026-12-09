import { describe, expect, it } from 'vitest';
import { addItem, addSecondary, setContext, setOriginMinutes, startCatchUp, type CatchUpState } from '../src/core/catchup';
import { commitCatchUp, freeSpans, revertCatchUp } from '../src/core/catchup-save';
import { Store, emptySnapshot, mergeSnapshots } from '../src/core/state';
import { MIN } from '../src/core/time';

const T12 = new Date(2026, 11, 8, 12, 0, 0).getTime();
const NOW = T12 + 120 * MIN;

function scenario() {
  const s = new Store(emptySnapshot(T12));
  const origin = s.startEntry({ title: 'Transport', categoryId: 'cat-travel' }, T12);
  let st = startCatchUp(s.entries(), origin, s.categories(), NOW);
  const put = (x: CatchUpState, title: string, minutes: number, extra = {}) => addItem(x, { title, categoryId: null, minutes, ...extra }, s.entries(), s.categories());
  st = setOriginMinutes(st, 20);
  st = put(put(put(st, 'Lunch', 30), 'Shopping', 40), 'Prayer', 15);
  return { s, origin, st, put };
}

describe('saving a catch-up', () => {
  it('writes nothing before it is called', () => {
    const { s, origin } = scenario();
    expect(s.snap.entries[origin.id].end).toBeNull();
    expect(s.entries()).toHaveLength(1);
  });

  it('corrects the timer, adds the activities, and leaves unclassified time unrecorded: one confirmation', () => {
    const { s, origin, st } = scenario();
    let notified = 0;
    s.subscribe(() => notified++);
    const r = commitCatchUp(s, st, null, NOW);
    expect(r.ok).toBe(true);
    expect(notified).toBe(1); // one logical change
    expect(s.running()).toBeUndefined();
    const all = s.entries().sort((a, b) => a.start - b.start);
    expect(all.map((e) => [e.title, (e.end! - e.start) / MIN])).toEqual([['Transport', 20], ['Lunch', 30], ['Shopping', 40], ['Prayer', 15]]);
    expect(s.snap.entries[origin.id].corrected).toBeDefined();
    // The last 15 minutes are simply not recorded.
    expect(all.at(-1)!.end).toBe(NOW - 15 * MIN);
  });

  it('starts the pending timer after the last activity, so exactly one timer runs', () => {
    const { s, st } = scenario();
    const r = commitCatchUp(s, st, { title: 'Working', categoryId: null }, NOW);
    expect(r.ok).toBe(true);
    expect(s.entries().filter((e) => e.end === null)).toHaveLength(1);
    expect(s.running()?.title).toBe('Working');
  });

  it('links an existing task instead of creating one, and keeps project links', () => {
    const { s, st, put } = scenario();
    const x = put(st, 'Write report', 15, { taskId: 't1', projectId: 'p1' });
    commitCatchUp(s, x, null, NOW);
    const e = s.entries().find((v) => v.title === 'Write report');
    expect(e?.taskId).toBe('t1');
    expect(e?.projectId).toBe('p1');
    expect(Object.keys(s.snap.tasks ?? {})).toHaveLength(0);
  });

  it('saving twice (double tap, retry) does not duplicate anything', () => {
    const { s, st } = scenario();
    expect(commitCatchUp(s, st, null, NOW).ok).toBe(true);
    const second = commitCatchUp(s, st, null, NOW);
    expect(second.ok).toBe(false);
    expect(s.entries()).toHaveLength(4);
  });

  it('the same catch-up saved from two devices lands on the same records after sync', () => {
    const a = scenario();
    const b = new Store(JSON.parse(JSON.stringify(a.s.snap)));
    const stB = { ...a.st, origin: b.snap.entries[a.origin.id] };
    commitCatchUp(a.s, a.st, null, NOW);
    commitCatchUp(b, stB, null, NOW + 1000);
    const merged = mergeSnapshots(a.s.snap, b.snap, NOW + 2000).merged;
    const live = Object.values(merged.entries).filter((e) => !e.deleted && !e.kind);
    expect(live.map((e) => e.title).sort()).toEqual(['Lunch', 'Prayer', 'Shopping', 'Transport']);
  });

  it('does not add an identical entry that is already recorded for that time', () => {
    const { s, st } = scenario();
    s.logEntry({ title: 'lunch', categoryId: null, start: T12 + 20 * MIN, end: T12 + 50 * MIN }, NOW);
    // an entry recorded inside the period moves the limit, so build the state from a clean copy of the layout
    const clean = { ...st, limit: NOW };
    const r = commitCatchUp(s, clean, null, NOW);
    expect(r.ok && r.receipt.notes.join(' ')).toMatch(/already recorded/);
    expect(s.entries().filter((e) => e.title.toLowerCase() === 'lunch')).toHaveLength(1);
  });

  it('one Undo puts everything back, including the pending start', () => {
    const { s, origin, st } = scenario();
    const r = commitCatchUp(s, st, { title: 'Working', categoryId: null }, NOW);
    if (!r.ok) throw new Error(r.reason);
    expect(revertCatchUp(s, r.receipt, NOW + 1000)).toBe(true);
    expect(s.entries()).toHaveLength(1);
    expect(s.running()?.id).toBe(origin.id);
    expect(s.snap.entries[origin.id].corrected).toBeUndefined();
  });

  it('refuses a timer that was already stopped, a future end, or a layout that does not fit', () => {
    const { s, origin, st } = scenario();
    expect(commitCatchUp(s, st, null, T12 + 30 * MIN).ok).toBe(false);
    const tight = setOriginMinutes(st, 120);
    expect(commitCatchUp(s, tight, null, NOW).ok).toBe(false);
    s.stopRunning(NOW);
    expect(commitCatchUp(s, st, null, NOW).ok).toBe(false);
    expect(s.snap.entries[origin.id].end).toBe(NOW);
  });

  it('rolls back completely if something throws halfway', () => {
    const { s, st } = scenario();
    const before = s.snap;
    const orig = s.logKind.bind(s);
    s.logKind = () => { throw new Error('boom'); };
    const withCtx = setContext(st, 'Café');
    const r = commitCatchUp(s, withCtx, null, NOW);
    s.logKind = orig;
    expect(r.ok).toBe(false);
    expect(s.snap).toBe(before);
  });
});

describe('saving context and alongside', () => {
  it('records one context for the period and a secondary inside the primary, with no extra time', () => {
    const { s, st, put } = scenario();
    let x = setContext(put(setOriginMinutes(startCatchUp(s.entries(), st.origin, s.categories(), NOW), 30), 'Working', 60), 'Café');
    x = addSecondary(x, { title: 'Socializing', categoryId: null, minutes: 30 }, s.entries(), s.categories());
    const r = commitCatchUp(s, x, null, NOW);
    expect(r.ok).toBe(true);
    expect(s.contexts()).toHaveLength(1);
    expect(s.contexts()[0]).toMatchObject({ title: 'Café', start: T12 });
    const side = s.secondaries()[0];
    const work = s.entries().find((e) => e.title === 'Working')!;
    expect(side.start).toBeGreaterThanOrEqual(work.start);
    expect(side.end!).toBeLessThanOrEqual(work.end!);
    const primaryTotal = s.entries().reduce((n, e) => n + ((e.end ?? NOW) - e.start), 0);
    expect(primaryTotal).toBe(90 * MIN);
  });

  it('leaves an existing context as it is and only fills the rest', () => {
    const { s, st, put } = scenario();
    s.logKind('context', { title: 'Office', categoryId: null, start: T12 - 60 * MIN, end: T12 + 30 * MIN }, NOW);
    const x = setContext(put(setOriginMinutes(startCatchUp(s.entries(), st.origin, s.categories(), NOW), 30), 'Working', 60), 'Café');
    commitCatchUp(s, x, null, NOW);
    const cafe = s.contexts().find((c) => c.title === 'Café')!;
    expect(cafe.start).toBe(T12 + 30 * MIN);
  });

  it('undo removes the context and the secondary too', () => {
    const { s, st, put } = scenario();
    let x = setContext(put(setOriginMinutes(startCatchUp(s.entries(), st.origin, s.categories(), NOW), 30), 'Working', 60), 'Café');
    x = addSecondary(x, { title: 'Chat', categoryId: null, minutes: 15 }, s.entries(), s.categories());
    const r = commitCatchUp(s, x, null, NOW);
    if (!r.ok) throw new Error(r.reason);
    revertCatchUp(s, r.receipt, NOW + 1);
    expect(s.contexts()).toHaveLength(0);
    expect(s.secondaries()).toHaveLength(0);
  });

  it('a secondary activity still running beside the forgotten timer ends with it', () => {
    const { s, st } = scenario();
    s.startSecondary({ title: 'Podcast', categoryId: null }, T12 + 5 * MIN);
    commitCatchUp(s, st, null, NOW);
    expect(s.runningSecondary()).toBeUndefined();
    expect(s.secondaries()[0].end).toBe(T12 + 20 * MIN);
  });
});

describe('freeSpans', () => {
  it('subtracts taken spans', () => {
    expect(freeSpans(0, 100 * MIN, [{ start: 20 * MIN, end: 40 * MIN }])).toEqual([{ start: 0, end: 20 * MIN }, { start: 40 * MIN, end: 100 * MIN }]);
    expect(freeSpans(0, 10 * MIN, [{ start: -5 * MIN, end: 20 * MIN }])).toEqual([]);
  });
});
