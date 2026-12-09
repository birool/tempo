import { describe, expect, it } from 'vitest';
import { MERGE_GAP, limits, mergeCandidates, mergeEntries, moveEntry, resizeEnd, resizeStart, snap, splitEntry } from '../src/core/timeline-edit';
import type { Entry } from '../src/core/types';

const MIN = 60_000;
const D = new Date(2026, 11, 4).getTime(); // a local midnight
const at = (h: number, m = 0) => D + h * 3_600_000 + m * MIN;
const NOW = at(20);
const mk = (id: string, s: number, e: number | null, extra: Partial<Entry> = {}): Entry => ({
  id, title: id, categoryId: null, tags: [], start: s, end: e, pauses: [], data: {}, note: '', source: 'manual', createdAt: 0, updatedAt: 0, ...extra,
});

describe('snap', () => {
  it('rounds to five minutes and to one when asked', () => {
    expect(snap(at(10, 2))).toBe(at(10, 0));
    expect(snap(at(10, 3))).toBe(at(10, 5));
    expect(snap(at(10, 3), MIN)).toBe(at(10, 3));
  });
});

describe('move', () => {
  const a = mk('a', at(9), at(10));
  const b = mk('b', at(11), at(12));
  const c = mk('c', at(12, 30), at(13));
  it('keeps the duration and snaps', () => {
    const r = moveEntry([a, b, c], b, at(11, 17), NOW);
    expect(r.changed[0].start).toBe(at(11, 15));
    expect(r.changed[0].end).toBe(at(12, 15));
  });
  it('stops at the neighbour instead of overwriting it', () => {
    const r = moveEntry([a, b, c], b, at(9, 20), NOW);
    expect(r.changed[0].start).toBe(at(10));
    expect(r.stoppedBy?.id).toBe('a');
    const r2 = moveEntry([a, b, c], b, at(13), NOW);
    expect(r2.changed[0].end).toBe(at(12, 30));
    expect(r2.stoppedBy?.id).toBe('c');
  });
  it('moves breaks with the entry', () => {
    const e = mk('e', at(14), at(15), { pauses: [{ start: at(14, 20), end: at(14, 30) }] });
    const r = moveEntry([e], e, at(14, 30), NOW);
    expect(r.changed[0].pauses[0]).toEqual({ start: at(14, 50), end: at(15) });
  });
  it('never moves into the future and never moves a running entry', () => {
    const e = mk('e', at(19), at(19, 30));
    expect(moveEntry([e], e, at(21), NOW).changed[0].end).toBe(NOW);
    const run = mk('r', at(19), null);
    expect(moveEntry([run], run, at(18), NOW).blocked).toBe(true);
  });
  it('stays inside the visible day when given a window', () => {
    const e = mk('e', at(0, 30), at(1, 30));
    const r = moveEntry([e], e, at(-2), NOW, { window: { from: D, to: D + 86_400_000 } });
    expect(r.changed[0].start).toBe(D);
  });
});

describe('resize', () => {
  it('stops at a neighbour that is not touching', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(11), at(12));
    const r = resizeEnd([a, b], a, at(11, 40), NOW);
    expect(r.changed).toHaveLength(1);
    expect(r.changed[0].end).toBe(at(11));
    expect(r.stoppedBy?.id).toBe('b');
  });
  it('moves a shared edge for both entries', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(10), at(12));
    const r = resizeEnd([a, b], a, at(10, 30), NOW);
    expect(r.changed.map((x) => [x.id, x.start, x.end])).toEqual([['a', at(9), at(10, 30)], ['b', at(10, 30), at(12)]]);
  });
  it('lets a shared edge give way only down to one minute', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(10), at(11));
    const r = resizeEnd([a, b], a, at(12), NOW);
    expect(r.changed[1].start).toBe(at(11) - MIN);
    expect(r.stoppedBy?.id).toBe('b');
  });
  it('start edge moves the previous entry end when touching', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(10), at(11));
    const r = resizeStart([a, b], b, at(9, 30), NOW);
    expect(r.changed.map((x) => [x.id, x.start, x.end])).toEqual([['b', at(9, 30), at(11)], ['a', at(9), at(9, 30)]]);
  });
  it('cannot shrink below a minute or past a break', () => {
    const e = mk('e', at(9), at(10), { pauses: [{ start: at(9, 40), end: at(9, 50) }] });
    expect(resizeEnd([e], e, at(9, 10), NOW).changed[0].end).toBe(at(9, 50));
    expect(resizeStart([e], e, at(9, 55), NOW).changed[0].start).toBe(at(9, 40));
  });
  it('a running entry can change its start but not its end', () => {
    const r = mk('r', at(19), null);
    expect(resizeEnd([r], r, at(19, 30), NOW).blocked).toBe(true);
    expect(resizeStart([r], r, at(18, 30), NOW).changed[0].start).toBe(at(18, 30));
  });
  it('handles an entry across midnight', () => {
    const e = mk('e', at(23), at(24, 30));
    const r = resizeEnd([e], e, at(25), D + 3 * 86_400_000);
    expect(r.changed[0].end).toBe(at(25));
  });
});

describe('limits', () => {
  it('finds neighbours either side and ignores entries it already overlaps', () => {
    const a = mk('a', at(8), at(9));
    const e = mk('e', at(10), at(11));
    const o = mk('o', at(10, 30), at(11, 30));
    const c = mk('c', at(12), at(13));
    const l = limits([a, e, o, c], e, NOW);
    expect(l.lo).toBe(at(9));
    expect(l.hi).toBe(at(12));
  });
});

describe('split', () => {
  it('divides time and breaks, and keeps the details', () => {
    const e = mk('e', at(9), at(12), { title: 'Reading', tags: ['book'], pauses: [{ start: at(10, 50), end: at(11, 10) }] });
    const [x, y] = splitEntry(e, at(11), 'new', NOW)!;
    expect([x.start, x.end, y.start, y.end]).toEqual([at(9), at(11), at(11), at(12)]);
    expect(x.pauses).toEqual([{ start: at(10, 50), end: at(11) }]);
    expect(y.pauses).toEqual([{ start: at(11), end: at(11, 10) }]);
    expect(y.title).toBe('Reading');
    expect(y.id).toBe('new');
  });
  it('refuses halves shorter than a minute', () => {
    const e = mk('e', at(9), at(10));
    expect(splitEntry(e, at(9), 'n', NOW)).toBeNull();
    expect(splitEntry(e, at(10), 'n', NOW)).toBeNull();
  });
  it('splits a running entry into a finished part and a running part', () => {
    const e = mk('e', at(18), null);
    const [x, y] = splitEntry(e, at(19), 'n', NOW)!;
    expect(x.end).toBe(at(19));
    expect(y.end).toBeNull();
  });
});

describe('merge', () => {
  it('combines touching entries and fills blanks', () => {
    const a = mk('a', at(9), at(10), { title: '', tags: ['x'], note: 'one' });
    const b = mk('b', at(10), at(11), { title: 'Reading', tags: ['y'], note: 'two', categoryId: 'c1' });
    const m = mergeEntries(a, b, NOW)!;
    expect([m.id, m.title, m.categoryId, m.start, m.end]).toEqual(['a', 'Reading', 'c1', at(9), at(11)]);
    expect(m.tags).toEqual(['x', 'y']);
    expect(m.note).toBe('one\ntwo');
  });
  it('absorbs a gap of up to two minutes but not more', () => {
    const a = mk('a', at(9), at(10));
    expect(mergeEntries(a, mk('b', at(10, 2), at(11)), NOW)).not.toBeNull();
    expect(mergeEntries(a, mk('b', at(10, 3), at(11)), NOW)).toBeNull();
    expect(MERGE_GAP).toBe(2 * MIN);
  });
  it('finds the neighbours that can be combined', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(10), at(11));
    const c = mk('c', at(11), at(12));
    const far = mk('far', at(14), at(15));
    expect(mergeCandidates([a, b, c, far], b, NOW)).toEqual({ prev: a, next: c });
    expect(mergeCandidates([a, b, c, far], far, NOW)).toEqual({ prev: null, next: null });
  });
  it('a running second entry makes the result running', () => {
    const a = mk('a', at(9), at(10));
    const b = mk('b', at(10), null);
    expect(mergeEntries(a, b, NOW)!.end).toBeNull();
  });
});
