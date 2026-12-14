import { t } from '../i18n';
import { isEmptyValue } from './fields';
import { startOfDay } from './time';
import type { Category, ChecklistItem, Entry, ID } from './types';

/**
 * A "thread" is one piece of ongoing work: the same title in the same category, however many days it spans.
 * Nothing is created or named by the user. Threads are derived from the finished entries they already have,
 * so "Building a pdf reader" typed on Monday and again on Tuesday is simply the same thread.
 */
export interface Thread {
  key: string;
  title: string;
  categoryId: ID | null;
  sessions: number;
  /** Distinct calendar days with at least one session. */
  days: number;
  /** Active time over all sessions (breaks are not counted). */
  totalMs: number;
  /** Start of the most recent session. */
  lastStart: number;
  /** The most recent finished session. */
  last: Entry;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

export const threadKey = (title: string, categoryId: ID | null): string => `${norm(title)}|${categoryId ?? ''}`;

const counts = (e: Entry): boolean => !e.deleted && e.source !== 'sample' && e.end !== null && !!e.title.trim();

/** All threads, most recently worked first. Running entries are not part of a thread yet. */
export function buildThreads(entries: Entry[]): Thread[] {
  const map = new Map<string, { t: Thread; days: Set<number> }>();
  for (const e of entries) {
    if (!counts(e)) continue;
    const key = threadKey(e.title, e.categoryId);
    const ms = (e.end as number) - e.start - e.pauses.reduce((sum, p) => sum + Math.max(0, (p.end ?? (e.end as number)) - p.start), 0);
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { t: { key, title: e.title.trim(), categoryId: e.categoryId, sessions: 1, days: 1, totalMs: Math.max(0, ms), lastStart: e.start, last: e }, days: new Set([startOfDay(e.start)]) });
      continue;
    }
    cur.t.sessions++;
    cur.t.totalMs += Math.max(0, ms);
    cur.days.add(startOfDay(e.start));
    if (e.start > cur.t.lastStart) {
      cur.t.lastStart = e.start;
      cur.t.last = e;
      cur.t.title = e.title.trim();
    }
  }
  return [...map.values()]
    .map(({ t, days }) => ({ ...t, days: days.size }))
    .sort((a, b) => b.lastStart - a.lastStart);
}

/**
 * The thread a title belongs to. With a category, only that exact thread; with `undefined`,
 * the most recently worked thread of that title in any category (typing a known title is enough).
 */
export function findThread(entries: Entry[], title: string, categoryId?: ID | null): Thread | null {
  if (!title.trim()) return null;
  const key = categoryId === undefined ? null : threadKey(title, categoryId);
  const t = norm(title);
  return buildThreads(entries).find((x) => (key ? x.key === key : norm(x.title) === t)) ?? null;
}

/** Threads whose title contains what was typed. Titles that start with it come first, then most recent. */
export function searchThreads(entries: Entry[], query: string, limit = 5): Thread[] {
  const q = norm(query);
  if (!q) return [];
  const hits = buildThreads(entries).filter((t) => norm(t.title).includes(q) && norm(t.title) !== q);
  const starts = (t: Thread) => Number(norm(t.title).startsWith(q));
  return hits.sort((a, b) => starts(b) - starts(a) || b.lastStart - a.lastStart).slice(0, limit);
}

export interface RecapItem {
  label: string;
  text: string;
}

const clip = (s: string, n = 260): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/**
 * What the last session left behind, to show when you pick the work up again:
 * its note, its free-text fields (outcome, takeaways), and checklist items that are still open.
 */
export function recap(entry: Entry, category: Category | undefined): RecapItem[] {
  const out: RecapItem[] = [];
  if (entry.note.trim()) out.push({ label: t('Note'), text: clip(entry.note) });
  for (const f of category?.fields ?? []) {
    const v = entry.data[f.key];
    if (isEmptyValue(v)) continue;
    if (f.type === 'longtext' && typeof v === 'string') out.push({ label: f.label, text: clip(v) });
    else if (f.type === 'checklist' && Array.isArray(v)) {
      const open = (v as ChecklistItem[]).filter((i) => i && !i.done && i.text);
      if (open.length) out.push({ label: t('{label}, still open', { label: f.label }), text: clip(open.map((i) => i.text).join(' · ')) });
    }
  }
  return out;
}
