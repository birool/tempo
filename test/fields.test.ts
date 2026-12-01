import { describe, expect, it } from 'vitest';
import { carryForward, cleanData, entryDetails, formatValue } from '../src/core/fields';
import { convertLegacy } from '../src/core/legacy';
import { seedCategories } from '../src/core/schema';
import { rememberedData } from '../src/core/suggest';
import type { Entry } from '../src/core/types';

const cats = seedCategories(0);
const reading = cats['cat-reading'];
const work = cats['cat-work'];
const T0 = new Date(2026, 10, 17, 9, 0, 0).getTime();

const entry = (over: Partial<Entry>): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2), title: 'x', categoryId: null, tags: [], start: T0, end: T0 + 3_600_000,
  pauses: [], data: {}, note: '', source: 'timer', createdAt: T0, updatedAt: T0, ...over,
});

describe('category fields', () => {
  it('formats values for chips', () => {
    const pages = reading.fields.find((f) => f.key === 'pages')!;
    expect(formatValue(pages, [120, 138])).toBe('p. 120–138');
    expect(formatValue(pages, [138, null])).toBe('p. 138→');
    expect(formatValue(pages, [null, null])).toBe('');
    const progress = cats['cat-learning'].fields.find((f) => f.key === 'progress')!;
    expect(formatValue(progress, 40)).toBe('40%');
  });

  it('summarises an entry without long text', () => {
    const e = entry({ categoryId: 'cat-reading', data: { book: 'Atomic Habits', pages: [120, 138], highlights: 'long text' } });
    expect(entryDetails(e, reading)).toEqual(['Atomic Habits', 'p. 120–138']);
  });

  it('drops empty values', () => {
    expect(cleanData({ a: '', b: 'x', c: [], d: null, e: 0 })).toEqual({ b: 'x', e: 0 });
  });

  it('continues a page range where the last session ended and skips one-off fields', () => {
    const next = carryForward(reading, { book: 'Atomic Habits', pages: [120, 138], highlights: 'a line', purpose: 'Study' });
    expect(next).toEqual({ book: 'Atomic Habits', pages: [138, null] });
  });

  it('carries quick select fields for work but not the outcome', () => {
    const next = carryForward(work, { project: 'Tempo', workType: 'Development', outcome: 'done', priority: 'High' });
    expect(next).toEqual({ project: 'Tempo', workType: 'Development', priority: 'High' });
  });

  it('remembers the most recent values per category', () => {
    const older = entry({ categoryId: 'cat-reading', start: T0 - 2 * 86_400_000, data: { book: 'Old Book', pages: [1, 20] } });
    const newer = entry({ categoryId: 'cat-reading', start: T0 - 86_400_000, data: { book: 'Atomic Habits', pages: [100, 130] } });
    expect(rememberedData([older, newer], reading)).toEqual({ book: 'Atomic Habits', pages: [130, null] });
  });
});

describe('legacy conversion', () => {
  it('converts prototype rows and a running timer, deterministically', () => {
    const rows = [
      { id: 'abc', title: 'Chapter 6', cat: 'Reading', tags: ['book'], desc: 'notes', start: T0, end: T0 + 1_800_000 },
      { id: 'def', title: 'Plan', cat: 'Self-growth', tags: [], desc: '', start: T0 + 3_600_000, end: T0 + 4_000_000 },
      { id: 'bad', title: 'broken', start: 'x', end: 1 },
    ];
    const active = { title: 'Still going', cat: 'Deep work', tags: [], desc: '', start: T0 + 7_200_000 };
    const a = convertLegacy(rows, active, cats);
    const b = convertLegacy(rows, active, cats);
    expect(a.entries.map((e) => e.id)).toEqual(['legacy-abc', 'legacy-def', 'legacy-active']);
    expect(a.entries.map((e) => e.id)).toEqual(b.entries.map((e) => e.id));
    expect(a.entries[0].categoryId).toBe('cat-reading');
    expect(a.entries[0].note).toBe('notes');
    expect(a.entries[2].end).toBeNull();
    expect(a.categories.map((c) => c.name).sort()).toEqual(['Deep work', 'Self-growth']);
  });

  it('ignores an empty prototype timer', () => {
    expect(convertLegacy([], null, cats).entries).toEqual([]);
  });
});
