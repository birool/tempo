import { describe, expect, it } from 'vitest';
import { Store, emptySnapshot, mergeSnapshots } from '../src/core/state';
import { HOUR, MIN, activeMs } from '../src/core/time';

const T0 = new Date(2026, 10, 17, 9, 0, 0).getTime();

describe('store', () => {
  it('switching activities stops the running one at the same instant', () => {
    const s = new Store(emptySnapshot(T0));
    s.hydrate(s.snap);
    const a = s.startEntry({ title: 'A', categoryId: null }, T0);
    const b = s.startEntry({ title: 'B', categoryId: null }, T0 + 30 * MIN);
    const stoppedA = s.snap.entries[a.id];
    expect(stoppedA.end).toBe(T0 + 30 * MIN);
    expect(s.running()?.id).toBe(b.id);
  });

  it('a backdated start from before the running entry never leaves it with zero time', () => {
    const s = new Store(emptySnapshot(T0));
    const a = s.startEntry({ title: 'A', categoryId: null }, T0);
    const b = s.startEntry({ title: 'B', categoryId: null, start: T0 - 45 * MIN }, T0 + 2 * MIN);
    const stoppedA = s.snap.entries[a.id];
    expect(stoppedA.end).toBe(T0 + 2 * MIN);
    expect(activeMs(stoppedA, T0 + 3 * MIN)).toBe(2 * MIN);
    expect(s.snap.entries[b.id].start).toBe(T0 - 45 * MIN);
    expect(s.running()?.id).toBe(b.id);
  });

  it('pause then stop yields the active time only', () => {
    const s = new Store(emptySnapshot(T0));
    const a = s.startEntry({ title: 'A', categoryId: null }, T0);
    s.togglePause(T0 + 10 * MIN);
    s.togglePause(T0 + 20 * MIN);
    s.stopRunning(T0 + HOUR);
    expect(activeMs(s.snap.entries[a.id], T0 + 2 * HOUR)).toBe(50 * MIN);
  });

  it('soft-deletes and restores', () => {
    const s = new Store(emptySnapshot(T0));
    const e = s.logEntry({ title: 'x', categoryId: null, start: T0, end: T0 + HOUR }, T0);
    const prev = s.removeEntry(e.id, T0 + 1)!;
    expect(s.entries()).toHaveLength(0);
    s.restoreEntry(prev, T0 + 2);
    expect(s.entries()).toHaveLength(1);
  });

  it('creates a category once, case-insensitively', () => {
    const s = new Store(emptySnapshot(T0));
    const a = s.ensureCategory('Gardening', T0);
    const b = s.ensureCategory('gardening', T0);
    expect(a.id).toBe(b.id);
  });
});

describe('merge', () => {
  it('last write wins per entry and reports what must be pushed', () => {
    const s = new Store(emptySnapshot(T0));
    const e = s.logEntry({ title: 'local', categoryId: null, start: T0, end: T0 + HOUR }, T0 + 100);
    const remoteOld = { ...e, title: 'old remote', updatedAt: T0 + 50 };
    const r1 = mergeSnapshots(s.snap, { entries: { [e.id]: remoteOld } }, T0 + 200);
    expect(r1.merged.entries[e.id].title).toBe('local');
    expect(r1.push.entries).toContain(e.id);

    const remoteNew = { ...e, title: 'new remote', updatedAt: T0 + 500 };
    const r2 = mergeSnapshots(s.snap, { entries: { [e.id]: remoteNew } }, T0 + 600);
    expect(r2.merged.entries[e.id].title).toBe('new remote');
    expect(r2.push.entries).not.toContain(e.id);
  });

  it('keeps only one running entry when two devices both started one', () => {
    const s = new Store(emptySnapshot(T0));
    const a = s.startEntry({ title: 'laptop', categoryId: null }, T0);
    const remoteB = { ...a, id: 'bbbb', title: 'phone', start: T0 + 5 * MIN, updatedAt: T0 + 5 * MIN };
    const r = mergeSnapshots(s.snap, { entries: { bbbb: remoteB } }, T0 + 10 * MIN);
    const running = Object.values(r.merged.entries).filter((x) => x.end === null);
    expect(running).toHaveLength(1);
    expect(running[0].id).toBe('bbbb');
    expect(r.merged.entries[a.id].end).toBe(T0 + 5 * MIN);
  });

  it('never moves seeded categories into the push list', () => {
    const s = new Store(emptySnapshot(T0));
    const r = mergeSnapshots(s.snap, {}, T0);
    expect(r.push.categories).toBe(false);
  });
});
