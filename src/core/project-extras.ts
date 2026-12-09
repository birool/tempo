import type { ChecklistItem, ID } from './types';

export interface ProjectLink {
  id: ID;
  label: string;
  url: string;
}

/** The optional project fields added on top of name, status, notes, due and budget. */
export interface ProjectExtras {
  /** Every area (category) the project belongs to. The first one gives it its colour. */
  categoryIds?: ID[];
  outcome?: string;
  startDate?: string;
  priority?: 0 | 1 | 2 | 3;
  tags?: string[];
  milestones?: ChecklistItem[];
  links?: ProjectLink[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//i;

/** The area ids of a project, also for older projects that only have one `categoryId`. */
export function areaIds(p: ProjectExtras & { categoryId?: ID | null }): ID[] {
  return p.categoryIds?.length ? p.categoryIds : p.categoryId ? [p.categoryId] : [];
}

/**
 * Cleans the extra fields of a project before it is saved. Empty fields are dropped, `categoryId` always equals the
 * first area (so code that reads one category keeps working), and only http(s) links are kept.
 */
export function normalizeExtras<T extends ProjectExtras & { categoryId: ID | null }>(p: T): T {
  const { outcome, startDate, priority, tags, milestones, links, categoryIds, ...rest } = p;
  const ids = [...new Set(categoryIds ?? (rest.categoryId ? [rest.categoryId] : []))].slice(0, 6);
  const steps = (milestones ?? []).filter((m) => m.text.trim()).slice(0, 30);
  const good = (links ?? []).filter((l) => HTTP.test(l.url)).slice(0, 10);
  const cleanTags = [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 12);
  return {
    ...rest,
    categoryIds: ids,
    categoryId: ids[0] ?? null,
    ...(outcome?.trim() ? { outcome: outcome.trim().slice(0, 400) } : {}),
    ...(startDate && DAY.test(startDate) ? { startDate } : {}),
    ...(priority ? { priority } : {}),
    ...(cleanTags.length ? { tags: cleanTags } : {}),
    ...(steps.length ? { milestones: steps } : {}),
    ...(good.length ? { links: good } : {}),
  } as unknown as T;
}

/** Turns what a person typed into a web address, or null: "example.com/x" becomes "https://example.com/x". */
export function toHttpUrl(text: string): string | null {
  const t = text.trim();
  if (HTTP.test(t)) return t;
  return /^[\w-]+(\.[\w-]+)+/.test(t) ? `https://${t}` : null;
}

/** A day key (YYYY-MM-DD) moved by whole days, in local time. */
export function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(y, (m || 1) - 1, (d || 1) + days);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** "20h", "12h 30m", "1.5h", "90m" as minutes, or null when it is not a time. An empty text is also null. */
export function parseBudget(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const re = /(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\b/g;
  let total = 0;
  let used = 0;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1].replace(',', '.'));
    total += /^h/.test(m[2]) ? n * 60 : n;
    used += m[0].length;
  }
  const rest = t.replace(re, '').replace(/[\s,]|and/g, '');
  if (!used || rest) {
    return /^\d+$/.test(t) ? Math.min(100_000 * 60, Number(t) * 60) : null; // a bare number means hours
  }
  return Math.min(100_000 * 60, Math.round(total));
}

export function formatBudget(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}
