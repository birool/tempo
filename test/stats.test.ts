import { describe, expect, it } from 'vitest';
import { dayStats, recentDays } from '../src/core/stats';
import { HOUR, MIN, startOfDay } from '../src/core/time';
import type { Entry } from '../src/core/types';

const T0 = new Date(2026, 10, 17, 9, 0, 0).getTime();
const day = startOfDay(T0);

const entry = (over: Partial<Entry>): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2), title: 'x', categoryId: 'cat-work', tags: [], start: T0, end: T0 + HOUR,
  pauses: [], data: {}, note: '', source: 'timer', createdAt: T0, updatedAt: T0, ...over,
});

describe('day stats', () => {
  it('totals active time, separates breaks and groups by category', () => {
    const a = entry({ start: T0, end: T0 + 2 * HOUR, pauses: [{ start: T0 + HOUR, end: T0 + HOUR + 15 * MIN }] });
    const b = entry({ categoryId: 'cat-reading', start: T0 + 3 * HOUR, end: T0 + 4 * HOUR });
    const s = dayStats([a, b], day, T0 + 8 * HOUR);
    expect(s.total).toBe(2 * HOUR + 45 * MIN);
    expect(s.breaks).toBe(15 * MIN);
    expect(s.sessions).toBe(2);
    expect(s.byCategory[0]).toEqual({ categoryId: 'cat-work', ms: 105 * MIN });
    expect(s.overlaps.count).toBe(0);
  });

  it('counts a running entry up to now and reports overlaps', () => {
    const a = entry({ start: T0, end: T0 + 2 * HOUR });
    const b = entry({ start: T0 + HOUR, end: null });
    const s = dayStats([a, b], day, T0 + 3 * HOUR);
    expect(s.total).toBe(2 * HOUR + 2 * HOUR);
    expect(s.overlaps.count).toBe(1);
    expect(s.overlaps.first?.id).toBe(a.id);
  });

  it('splits an entry that crosses midnight between the two days', () => {
    const late = entry({ start: new Date(2026, 10, 17, 23, 0).getTime(), end: new Date(2026, 10, 18, 1, 0).getTime() });
    const now = new Date(2026, 10, 18, 12, 0).getTime();
    expect(dayStats([late], day, now).total).toBe(HOUR);
    expect(dayStats([late], startOfDay(now), now).total).toBe(HOUR);
  });

  it('lists the last seven days oldest first', () => {
    const a = entry({ start: T0, end: T0 + HOUR });
    const r = recentDays([a], day, 7, T0 + 5 * HOUR);
    expect(r).toHaveLength(7);
    expect(r[6]).toEqual({ day, ms: HOUR });
    expect(r[0].ms).toBe(0);
  });
});
