import { describe, expect, it } from 'vitest';
import { carryForThread } from '../src/core/fields';
import { seedCategories } from '../src/core/schema';
import { suggestStarts } from '../src/core/suggest';
import { buildThreads, findThread, recap, searchThreads, threadKey } from '../src/core/threads';
import { DAY, HOUR, MIN, fmtWhen } from '../src/core/time';
import type { Entry } from '../src/core/types';

const cats = seedCategories(0);
const work = cats['cat-work'];
const reading = cats['cat-reading'];
// Thursday 26 Nov 2026, 22:00 local
const NOW = new Date(2026, 10, 26, 22, 0, 0).getTime();
const YESTERDAY = NOW - DAY - 2 * HOUR;

const entry = (over: Partial<Entry>): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2), title: 'x', categoryId: null, tags: [], start: NOW - HOUR, end: NOW, pauses: [], data: {}, note: '',
  source: 'timer', createdAt: NOW, updatedAt: NOW, ...over,
});

const pdf = (over: Partial<Entry> = {}) => entry({ title: 'Building a pdf reader', categoryId: 'cat-work', ...over });

describe('threads', () => {
  it('treats the same title and category as one piece of work across days', () => {
    const day1 = pdf({ start: YESTERDAY, end: YESTERDAY + HOUR });
    const day2 = pdf({ title: '  building A PDF reader ', start: NOW - 30 * MIN, end: NOW });
    const [t] = buildThreads([day1, day2]);
    expect(t.sessions).toBe(2);
    expect(t.days).toBe(2);
    expect(t.totalMs).toBe(HOUR + 30 * MIN);
    expect(t.last).toBe(day2);
    expect(t.key).toBe(threadKey('Building a pdf reader', 'cat-work'));
  });

  it('does not count breaks, deleted, sample, running or untitled entries', () => {
    const withBreak = pdf({ start: YESTERDAY, end: YESTERDAY + HOUR, pauses: [{ start: YESTERDAY + 20 * MIN, end: YESTERDAY + 30 * MIN }] });
    const junk = [pdf({ deleted: true }), pdf({ source: 'sample' }), pdf({ end: null }), pdf({ title: '' })];
    const [t] = buildThreads([withBreak, ...junk]);
    expect(t.sessions).toBe(1);
    expect(t.totalMs).toBe(50 * MIN);
  });

  it('keeps different categories apart', () => {
    const a = pdf();
    const b = pdf({ categoryId: 'cat-learning' });
    expect(buildThreads([a, b])).toHaveLength(2);
  });

  it('orders by most recently worked', () => {
    const old = entry({ title: 'Old thing', start: NOW - 5 * DAY, end: NOW - 5 * DAY + HOUR });
    const recent = pdf();
    expect(buildThreads([old, recent]).map((t) => t.title)).toEqual(['Building a pdf reader', 'Old thing']);
  });

  it('finds a thread by title alone, or by title and category', () => {
    const entries = [pdf({ start: YESTERDAY, end: YESTERDAY + HOUR }), pdf({ categoryId: 'cat-learning', start: NOW - 3 * DAY, end: NOW - 3 * DAY + HOUR })];
    expect(findThread(entries, 'building a pdf reader')?.categoryId).toBe('cat-work');
    expect(findThread(entries, 'Building a pdf reader', 'cat-learning')?.categoryId).toBe('cat-learning');
    expect(findThread(entries, 'Building a pdf reader', null)).toBeNull();
    expect(findThread(entries, '   ')).toBeNull();
  });

  it('searches by what was typed, starts-with first, never offering what is already fully typed', () => {
    const entries = [
      entry({ title: 'Pdf reader research', start: NOW - 3 * DAY, end: NOW - 3 * DAY + HOUR }),
      entry({ title: 'Building a pdf reader', start: NOW - HOUR, end: NOW }),
      entry({ title: 'Weekly review', start: NOW - 2 * HOUR, end: NOW - HOUR }),
    ];
    expect(searchThreads(entries, 'pdf').map((t) => t.title)).toEqual(['Pdf reader research', 'Building a pdf reader']);
    expect(searchThreads(entries, 'Weekly review')).toEqual([]);
    expect(searchThreads(entries, '')).toEqual([]);
  });
});

describe('what you left for yourself', () => {
  it('recaps the note, free-text outcome and open checklist items, not finished ones', () => {
    const meetings = cats['cat-meetings'];
    const e = entry({
      note: 'Check how the  renderer\nhandles scanned pages',
      data: { agenda: '', decisions: 'Use pdf.js', actions: [{ id: '1', text: 'Email Sam', done: false }, { id: '2', text: 'Book room', done: true }] },
    });
    expect(recap(e, meetings)).toEqual([
      { label: 'Note', text: 'Check how the renderer handles scanned pages' },
      { label: 'Decisions', text: 'Use pdf.js' },
      { label: 'Action items, still open', text: 'Email Sam' },
    ]);
  });

  it('recaps the outcome of a work session', () => {
    expect(recap(pdf({ data: { outcome: 'We are doing so far so good' } }), work)).toEqual([{ label: 'Outcome', text: 'We are doing so far so good' }]);
  });

  it('is empty when the session left nothing', () => {
    expect(recap(pdf(), work)).toEqual([]);
  });

  it('shortens very long text', () => {
    const [r] = recap(pdf({ note: 'word '.repeat(200) }), work);
    expect(r.text.length).toBeLessThanOrEqual(260);
    expect(r.text.endsWith('…')).toBe(true);
  });
});

describe('carrying work into the next session', () => {
  it('keeps what the work is and drops how the session went', () => {
    const data = { project: 'Web App', workType: 'Development', priority: 'Normal', deliverable: 'A modern pdf reader with translation', outcome: 'So far so good' };
    expect(carryForThread(work, data)).toEqual({
      project: 'Web App', workType: 'Development', priority: 'Normal', deliverable: 'A modern pdf reader with translation',
    });
  });

  it('still continues a page range where it ended', () => {
    expect(carryForThread(reading, { book: 'Atomic Habits', pages: [120, 138], highlights: 'x' })).toEqual({ book: 'Atomic Habits', pages: [138, null] });
  });

  it('carries nothing without a category', () => {
    expect(carryForThread(undefined, { a: 'b' })).toEqual({});
  });
});

describe('suggestions know when work last happened', () => {
  it('reports the latest session and uses its details, whatever order entries arrive in', () => {
    const newer = pdf({ start: NOW - HOUR, end: NOW, data: { project: 'New' } });
    const older = pdf({ start: YESTERDAY, end: YESTERDAY + HOUR, data: { project: 'Old' } });
    const [s] = suggestStarts([newer, older], NOW, 4);
    expect(s.last).toBe(newer.start);
    expect(s.data).toEqual({ project: 'New' });
    const [s2] = suggestStarts([older, newer], NOW, 4);
    expect(s2.data).toEqual({ project: 'New' });
  });
});

describe('when, in words', () => {
  it('says earlier today, yesterday, a weekday, or a date', () => {
    expect(fmtWhen(NOW - 30 * 1000, NOW)).toBe('just now');
    expect(fmtWhen(NOW - 3 * HOUR, NOW)).toBe('earlier today');
    expect(fmtWhen(NOW - DAY, NOW)).toBe('yesterday');
    expect(fmtWhen(NOW - 3 * DAY, NOW)).toMatch(/^[A-Za-z]{3,}/);
    expect(fmtWhen(NOW - 3 * DAY, NOW)).not.toBe('yesterday');
    expect(fmtWhen(NOW - 20 * DAY, NOW)).toMatch(/\d/);
  });
});
