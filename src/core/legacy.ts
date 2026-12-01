import type { Category, Entry } from './types';
import { colorForName } from './schema';

/**
 * The first Tempo prototype stored `{id,title,cat,tags,desc,start,end}` rows in monthly `log-YYYY-MM`
 * documents and a running timer in an `active` document (or, on one device, in localStorage).
 * This converts them into the current model without changing the originals. Ids are deterministic,
 * so converting the same rows twice yields the same entries and the newer edit always wins.
 */

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'x';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface LegacyResult {
  entries: Entry[];
  categories: Category[];
}

export function convertLegacy(rawEntries: unknown[], rawActive: unknown, known: Record<string, Category>): LegacyResult {
  const created = new Map<string, Category>();
  const byName = new Map<string, Category>();
  for (const c of Object.values(known)) if (!c.deleted) byName.set(c.name.toLowerCase(), c);

  const categoryFor = (name: string): string | null => {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) return null;
    const hit = byName.get(clean.toLowerCase()) ?? created.get(clean.toLowerCase());
    if (hit) return hit.id;
    const cat: Category = {
      id: `cat-legacy-${slug(clean)}`, name: clean, color: colorForName(clean), aliases: [], fields: [], createdAt: 1, updatedAt: 1,
    };
    created.set(clean.toLowerCase(), cat);
    return cat.id;
  };

  const entries: Entry[] = [];
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (!isNum(r.start) || !isNum(r.end) || r.end < r.start) continue;
    entries.push({
      id: `legacy-${str(r.id) || r.start}`, title: str(r.title), categoryId: categoryFor(str(r.cat)), tags: strs(r.tags),
      start: r.start, end: r.end, pauses: [], data: {}, note: str(r.desc), source: 'timer',
      createdAt: r.start, updatedAt: r.end,
    });
  }

  if (rawActive && typeof rawActive === 'object') {
    const a = rawActive as Record<string, unknown>;
    if (isNum(a.start)) {
      entries.push({
        id: 'legacy-active', title: str(a.title), categoryId: categoryFor(str(a.cat)), tags: strs(a.tags),
        start: a.start, end: null, pauses: [], data: {}, note: str(a.desc), source: 'timer', createdAt: a.start, updatedAt: a.start,
      });
    }
  }
  return { entries, categories: [...created.values()] };
}
