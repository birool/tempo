// src\core\export.ts
import type { Entry, Snapshot } from './types';
import { activeMs, breakMs } from './time';

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(snap: Snapshot, now: number): string {
  const cats = snap.categories;
  const head = ['start', 'end', 'active_minutes', 'break_minutes', 'title', 'category', 'tags', 'note', 'details', 'kind'];
  const rows = Object.values(snap.entries)
    .filter((e: Entry) => !e.deleted && !e.inbox && e.source !== 'sample')
    .sort((a, b) => a.start - b.start)
    .map((e) => [
      new Date(e.start).toISOString(),
      e.end ? new Date(e.end).toISOString() : '',
      Math.round(activeMs(e, now) / 60000),
      Math.round(breakMs(e, now) / 60000),
      e.title,
      e.categoryId ? cats[e.categoryId]?.name ?? '' : '',
      e.tags.join(' '),
      e.note,
      Object.keys(e.data).length ? e.data : '',
      // Blank for a primary activity. Contexts and secondary activities are not time: leave them out of any sum.
      e.kind ?? '',
    ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
