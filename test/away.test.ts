import { describe, expect, it } from 'vitest';
import { detectAway } from '../src/core/away';
import { MIN, pauseEntry } from '../src/core/time';
import type { Entry } from '../src/core/types';

const NOW = 1_700_000_000_000;
const running = (over: Partial<Entry> = {}): Entry => ({
  id: 'a', title: 'Work', categoryId: null, tags: [], start: NOW - 120 * MIN, end: null, pauses: [], data: {}, note: '',
  source: 'timer', createdAt: 0, updatedAt: 0, ...over,
});

describe('detectAway', () => {
  it('asks when the page was last seen longer ago than the limit', () => {
    expect(detectAway(running(), NOW - 60 * MIN, NOW, 45)).toEqual({ from: NOW - 60 * MIN, to: NOW });
  });
  it('stays quiet for short absences', () => {
    expect(detectAway(running(), NOW - 10 * MIN, NOW, 45)).toBeNull();
  });
  it('does nothing without a running timer or a last-seen time', () => {
    expect(detectAway(undefined, NOW - 90 * MIN, NOW, 45)).toBeNull();
    expect(detectAway(running(), null, NOW, 45)).toBeNull();
  });
  it('never reports time from before the timer started', () => {
    const e = running({ start: NOW - 50 * MIN });
    expect(detectAway(e, NOW - 200 * MIN, NOW, 45)).toEqual({ from: NOW - 50 * MIN, to: NOW });
  });
  it('ignores a timer that is already on a break', () => {
    expect(detectAway(pauseEntry(running(), NOW - 70 * MIN), NOW - 60 * MIN, NOW, 45)).toBeNull();
  });
});
