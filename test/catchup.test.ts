import { describe, expect, it } from 'vitest';
import { addItem, addSecondary, catchUpPlan, changeMinutes, changeSecMinutes, layout, removeItem, setContext, setOriginMinutes, setItemMinutes, shiftSecStart, shiftStart, startCatchUp, summaryLines, type CatchUpState } from '../src/core/catchup';
import { Store, emptySnapshot } from '../src/core/state';
import { MIN } from '../src/core/time';
import type { Entry } from '../src/core/types';

const T12 = new Date(2026, 11, 8, 12, 0, 0).getTime();
const NOW = T12 + 120 * MIN;

function setup(start = T12, now = NOW) {
  const s = new Store(emptySnapshot(start));
  const origin = s.startEntry({ title: 'Transport', categoryId: 'cat-travel' }, start);
  const st = startCatchUp(s.entries(), origin, s.categories(), now);
  return { s, origin, st };
}
const add = (st: CatchUpState, s: Store, title: string, minutes: number, extra = {}) => addItem(st, { title, categoryId: null, minutes, ...extra }, s.entries(), s.categories());
const hm = (t: number) => new Date(t).getHours() * 60 + new Date(t).getMinutes();

describe('smart catch-up layout', () => {
  it('lays the scenario out one after another from the corrected end', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 20);
    x = add(x, s, 'Lunch', 30);
    x = add(x, s, 'Shopping', 40);
    x = add(x, s, 'Prayer', 15);
    const rows = layout(x).rows;
    expect(rows.map((r) => [r.kind, hm(r.start), hm(r.end)])).toEqual([
      ['item', 12 * 60 + 20, 12 * 60 + 50],
      ['item', 12 * 60 + 50, 13 * 60 + 30],
      ['item', 13 * 60 + 30, 13 * 60 + 45],
      ['gap', 13 * 60 + 45, 14 * 60],
    ]);
    expect(summaryLines(x).map((l) => [l.label, l.ms / MIN])).toEqual([['Transport', 20], ['Lunch', 30], ['Shopping', 40], ['Prayer', 15], ['Unclassified', 15]]);
    expect(catchUpPlan(x).total).toBe(120 * MIN);
  });

  it('changing a length recalculates everything after it', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 20);
    x = add(add(x, s, 'Lunch', 30), s, 'Shopping', 40);
    const lunch = x.items[0].id;
    x = changeMinutes(x, lunch, 10);
    expect(layout(x).rows.filter((r) => r.kind === 'item').map((r) => hm(r.start))).toEqual([12 * 60 + 20, 13 * 60]);
  });

  it('moving a start later keeps the gap as unclassified time; moving earlier shortens the one before', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 20);
    x = add(add(x, s, 'Lunch', 30), s, 'Shopping', 40);
    const shop = x.items[1].id;
    const later = shiftStart(x, shop, 10 * MIN);
    expect(layout(later).rows.map((r) => r.kind)).toEqual(['item', 'gap', 'item', 'gap']);
    const earlier = shiftStart(x, shop, -10 * MIN);
    const rows = layout(earlier).rows.filter((r) => r.kind === 'item');
    expect(rows[0].end).toBe(rows[1].start);
    expect((rows[0].end - rows[0].start) / MIN).toBe(20);
  });

  it('a fixed start is kept when something before it changes length', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 20);
    x = add(add(x, s, 'Lunch', 30), s, 'Shopping', 40);
    x = shiftStart(x, x.items[1].id, 10 * MIN);
    x = changeMinutes(x, x.items[0].id, -5);
    const shop = layout(x).rows.find((r) => r.item?.title === 'Shopping');
    expect(hm(shop!.start)).toBe(13 * 60);
  });

  it('never passes now, or the next recorded entry, and blocks saving when something does not fit', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 60);
    x = add(x, s, 'Lunch', 45);
    x = add(x, s, 'Shopping', 45);
    x = add(x, s, 'Prayer', 45);
    const l = layout(x);
    expect(l.ok).toBe(false);
    expect(l.rows.filter((r) => r.kind === 'item').every((r) => r.end <= NOW)).toBe(true);
  });

  it('the length cannot be negative or extend beyond now', () => {
    const { st } = setup();
    expect(setOriginMinutes(st, -5).originMinutes).toBe(1);
    expect(setOriginMinutes(st, 9999).originMinutes).toBe(120);
    expect(layout(setOriginMinutes(st, 9999)).originEnd).toBeLessThanOrEqual(NOW);
  });

  it('stops at an entry that already exists after the timer began', () => {
    const s = new Store(emptySnapshot(T12));
    const origin = s.startEntry({ title: 'Transport', categoryId: null }, T12);
    s.logEntry({ title: 'Meeting', categoryId: null, start: T12 + 90 * MIN, end: T12 + 110 * MIN }, T12);
    const st = startCatchUp(s.entries(), origin, s.categories(), NOW);
    expect(st.limit).toBe(T12 + 90 * MIN);
  });

  it('works across midnight', () => {
    const start = new Date(2026, 11, 8, 23, 0, 0).getTime();
    const now = start + 180 * MIN;
    const { s, st } = setup(start, now);
    let x = setOriginMinutes(st, 30);
    x = add(add(x, s, 'Dinner', 45), s, 'Walk', 60);
    const rows = layout(x).rows.filter((r) => r.kind === 'item');
    expect(new Date(rows[1].start).getDate()).toBe(9);
    expect(rows[1].end - rows[1].start).toBe(60 * MIN);
    expect(layout(x).ok).toBe(true);
  });

  it('removing an activity removes what happened during it', () => {
    const { s, st } = setup();
    let x = add(setOriginMinutes(st, 20), s, 'Working', 60);
    x = addSecondary(x, { title: 'Chatting', categoryId: null, minutes: 15 }, s.entries(), s.categories());
    expect(x.secs).toHaveLength(1);
    expect(removeItem(x, x.items[0].id).secs).toHaveLength(0);
  });
});

describe('context and alongside in a catch-up', () => {
  it('names one context for the whole period without adding time', () => {
    const { s, st } = setup();
    let x = setOriginMinutes(st, 30);
    x = add(add(x, s, 'Reading', 40), s, 'Working', 50);
    const before = catchUpPlan(x).total;
    x = setContext(x, '  Café ');
    const plan = catchUpPlan(x);
    expect(plan.context).toEqual({ title: 'Café', start: T12, end: NOW });
    expect(plan.total).toBe(before);
    expect(setContext(x, '').context).toBeNull();
  });

  it('lays a secondary activity inside the activity it happened during and never adds its time', () => {
    const { s, st } = setup();
    let x = add(setOriginMinutes(st, 60), s, 'Working', 60);
    x = addSecondary(x, { title: 'Socializing', categoryId: null, minutes: 30 }, s.entries(), s.categories());
    x = shiftSecStart(x, x.secs[0].id, 15);
    const plan = catchUpPlan(x);
    expect(plan.secondaries).toHaveLength(1);
    const side = plan.secondaries[0];
    const work = plan.create[0];
    expect(hm(side.start)).toBe(hm(work.start) + 15);
    expect((side.end - side.start) / MIN).toBe(30);
    expect(side.end).toBeLessThanOrEqual(work.end);
    expect(plan.total).toBe(NOW - T12);
    expect(summaryLines(x).map((l) => l.label)).not.toContain('Socializing');
  });

  it('keeps a secondary activity inside its host when the host shrinks or moves', () => {
    const { s, st } = setup();
    let x = add(setOriginMinutes(st, 60), s, 'Working', 60);
    x = addSecondary(x, { title: 'Chatting', categoryId: null, minutes: 30 }, s.entries(), s.categories());
    x = shiftSecStart(x, x.secs[0].id, 40);
    expect(x.secs[0].minutes).toBeLessThanOrEqual(20);
    x = setItemMinutes(x, x.items[0].id, 30);
    const l = layout(x);
    expect(l.secRows[0].end).toBeLessThanOrEqual(l.rows[0].end);
    expect(changeSecMinutes(x, x.secs[0].id, 60).secs[0].minutes).toBeLessThanOrEqual(30);
  });
});

describe('catch-up on the origin entry', () => {
  it('is a plain Entry', () => {
    const { origin } = setup();
    const e: Entry = origin;
    expect(e.kind).toBeUndefined();
  });
});
