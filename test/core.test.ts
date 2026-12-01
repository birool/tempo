import { describe, expect, it } from 'vitest';
import { activeMs, breakMs, findGaps, findOverlaps, isPaused, pauseEntry, resumeEntry, stopEntry, trimNeighbours, parseInputKeeping, toLocalInput, HOUR, MIN } from '../src/core/time';
import { parseCapture } from '../src/core/parse';
import { seedCategories } from '../src/core/schema';
import { suggestStarts } from '../src/core/suggest';
import type { Entry } from '../src/core/types';

const T0 = new Date(2026, 10, 17, 9, 0, 0).getTime(); // 17 Nov 2026 09:00 local

const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2),
  title: 'x', categoryId: null, tags: [], start: T0, end: null, pauses: [], data: {}, note: '',
  source: 'timer', createdAt: T0, updatedAt: T0, ...over,
});

describe('minute-precision inputs', () => {
  it('keeps the original timestamp while the text still shows it', () => {
    const t = T0 + 37_000; // 09:00:37
    expect(parseInputKeeping(t, toLocalInput(t))).toBe(t);
  });
  it('parses a changed value normally', () => {
    expect(parseInputKeeping(T0, toLocalInput(T0 + 5 * MIN))).toBe(T0 + 5 * MIN);
  });
  it('parses when there is no original', () => {
    expect(parseInputKeeping(null, toLocalInput(T0))).toBe(T0);
  });
  it('lets a sub-minute entry validate: end stays after start', () => {
    const start = T0 + 5_000, end = T0 + 6_200;
    expect(parseInputKeeping(end, toLocalInput(end))).toBeGreaterThan(parseInputKeeping(start, toLocalInput(start)));
  });
});

describe('time engine', () => {
  it('computes elapsed from timestamps, excluding pauses', () => {
    let e = entry();
    e = pauseEntry(e, T0 + 30 * MIN);
    expect(isPaused(e)).toBe(true);
    e = resumeEntry(e, T0 + 40 * MIN);
    expect(activeMs(e, T0 + 60 * MIN)).toBe(50 * MIN);
    expect(breakMs(e, T0 + 60 * MIN)).toBe(10 * MIN);
  });

  it('keeps counting correctly after a long gap (sleep / refresh)', () => {
    const e = entry();
    expect(activeMs(e, T0 + 9 * HOUR)).toBe(9 * HOUR);
  });

  it('stop closes an open pause at the stop instant', () => {
    let e = pauseEntry(entry(), T0 + 20 * MIN);
    e = stopEntry(e, T0 + 50 * MIN);
    expect(e.end).toBe(T0 + 50 * MIN);
    expect(e.pauses[0].end).toBe(T0 + 50 * MIN);
    expect(activeMs(e, T0 + 99 * MIN)).toBe(20 * MIN);
  });

  it('clips active time to a window (midnight-spanning entries)', () => {
    const e = entry({ start: T0, end: T0 + 4 * HOUR });
    expect(activeMs(e, T0 + 5 * HOUR, T0 + 2 * HOUR, T0 + 10 * HOUR)).toBe(2 * HOUR);
  });

  it('finds overlaps and trims neighbours', () => {
    const a = entry({ id: 'a', start: T0, end: T0 + HOUR });
    const b = entry({ id: 'b', start: T0 + 2 * HOUR, end: T0 + 3 * HOUR });
    const cand = { id: 'c', start: T0 + 30 * MIN, end: T0 + 150 * MIN };
    const ov = findOverlaps([a, b], cand, T0 + 4 * HOUR);
    expect(ov.map((o) => o.entry.id)).toEqual(['a', 'b']);
    const trimmed = trimNeighbours(ov, { start: cand.start, end: cand.end as number });
    expect(trimmed.find((x) => x.id === 'a')?.end).toBe(cand.start);
    expect(trimmed.find((x) => x.id === 'b')?.start).toBe(cand.end);
  });

  it('finds untracked gaps between entries and up to now', () => {
    const a = entry({ start: T0, end: T0 + HOUR });
    const b = entry({ start: T0 + 2 * HOUR, end: T0 + 3 * HOUR });
    const gaps = findGaps([a, b], T0 - 2 * HOUR, T0 + 10 * HOUR, T0 + 4 * HOUR, 10 * MIN);
    expect(gaps).toEqual([
      { start: T0 + HOUR, end: T0 + 2 * HOUR },
      { start: T0 + 3 * HOUR, end: T0 + 4 * HOUR },
    ]);
  });

  it('does not report gaps when nothing is tracked', () => {
    expect(findGaps([], T0, T0 + HOUR, T0 + HOUR, MIN)).toEqual([]);
  });
});

describe('capture parser', () => {
  const cats = Object.values(seedCategories(0));
  const now = T0 + 5 * HOUR; // 14:00

  it('parses "reading Atomic Habits 45m ago #book"', () => {
    const p = parseCapture('reading Atomic Habits 45m ago #book', cats, now);
    expect(p.categoryId).toBe('cat-reading');
    expect(p.title).toBe('Atomic Habits');
    expect(p.tags).toEqual(['book']);
    expect(p.kind).toBe('start');
    expect(p.start).toBe(now - 45 * MIN);
    expect(p.end).toBeNull();
  });

  it('parses a finished duration as a log entry ending now', () => {
    const p = parseCapture('I spent 45 minutes researching competitors', cats, now);
    expect(p.kind).toBe('log');
    expect(p.end).toBe(now);
    expect(p.start).toBe(now - 45 * MIN);
    expect(p.title).toContain('researching competitors');
  });

  it('parses a time range', () => {
    const p = parseCapture('meeting 9:30-10:15 weekly sync', cats, now);
    expect(p.categoryId).toBe('cat-meetings');
    expect(p.kind).toBe('log');
    expect(p.end! - p.start).toBe(45 * MIN);
  });

  it('parses "since 9"', () => {
    const p = parseCapture('@work spec review since 9', cats, now);
    expect(p.categoryId).toBe('cat-work');
    expect(p.kind).toBe('start');
    expect(p.start).toBe(T0);
  });

  it('keeps plain text as a title with no guesses', () => {
    const p = parseCapture('fix the printer', cats, now);
    expect(p.title).toBe('fix the printer');
    expect(p.kind).toBe('start');
    expect(p.start).toBe(now);
  });
});

describe('suggestions', () => {
  it('ranks frequent, recent activities first', () => {
    const e1 = entry({ title: 'Atomic Habits', categoryId: 'cat-reading', start: T0 - 86_400_000, end: T0 - 86_400_000 + HOUR });
    const e2 = entry({ title: 'Atomic Habits', categoryId: 'cat-reading', start: T0 - 2 * 86_400_000, end: T0 - 2 * 86_400_000 + HOUR });
    const e3 = entry({ title: 'Invoices', categoryId: 'cat-finance', start: T0 - 20 * 86_400_000, end: T0 - 20 * 86_400_000 + HOUR });
    const s = suggestStarts([e1, e2, e3], T0, 4);
    expect(s[0].title).toBe('Atomic Habits');
  });
});
