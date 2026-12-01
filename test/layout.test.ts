import { describe, expect, it } from 'vitest';
import { layoutLanes } from '../src/core/layout';

const span = (s: [number, number]) => ({ start: s[0], end: s[1] });

describe('lane layout', () => {
  it('keeps back-to-back blocks in one lane', () => {
    const r = layoutLanes<[number, number]>([[0, 10], [10, 20]], span);
    expect(r.map((p) => [p.lane, p.lanes])).toEqual([[0, 1], [0, 1]]);
  });

  it('puts overlapping blocks side by side and reuses freed lanes', () => {
    const r = layoutLanes<[number, number]>([[0, 30], [10, 20], [25, 40], [50, 60]], span);
    expect(r.map((p) => [p.lane, p.lanes])).toEqual([[0, 2], [1, 2], [1, 2], [0, 1]]);
  });
});
