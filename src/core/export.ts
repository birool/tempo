// src\core\export.ts
import type { Entry, Snapshot } from './types';
import { activeMs, breakMs } from './time';

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toJson(snap: Snapshot): string {
  const entries = Object.values(snap.entries).filter((e) => !e.deleted && e.source !== 'sample');
  const categories = Object.values(snap.categories).filter((c) => !c.deleted);
  return JSON.stringify({ app: 'tempo', version: 1, exportedAt: new Date().toISOString(), categories, entries, tasks: Object.values(snap.tasks ?? {}).filter((t) => !t.deleted), prefs: snap.prefs }, null, 2);
}

export function toCsv(snap: Snapshot, now: number): string {
  const cats = snap.categories;
  const head = ['start', 'end', 'active_minutes', 'break_minutes', 'title', 'category', 'tags', 'note', 'details'];
  const rows = Object.values(snap.entries)
    .filter((e: Entry) => !e.deleted && e.source !== 'sample')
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
    ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
