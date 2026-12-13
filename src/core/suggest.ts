import { t } from '../i18n';
import type { Category, Entry, FieldData, FieldDef, Gap, ID } from './types';
import { DAY, endOf } from './time';
import { sourceValues } from './categories';
import { carryForward, isCarried, isEmptyValue } from './fields';

export interface StartSuggestion {
  key: string;
  title: string;
  categoryId: ID | null;
  data: FieldData;
  tags: string[];
  /** The project the latest session counted toward, so switching back keeps it. */
  projectId?: ID;
  score: number;
  /** Start of the most recent session of this activity. */
  last: number;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * What to offer in "Resume" chips: recent activities weighted by how recently,
 * how often, and how close to this time of day (and weekday) they happened.
 */
export function suggestStarts(entries: Entry[], now: number, limit = 4): StartSuggestion[] {
  const hour = new Date(now).getHours();
  const dow = new Date(now).getDay();
  const map = new Map<string, StartSuggestion>();
  for (const e of entries) {
    if (e.deleted || e.end === null || e.source === 'sample') continue;
    const title = e.title.trim();
    if (!title && !e.categoryId) continue;
    const age = (now - e.start) / DAY;
    if (age > 45) continue;
    const key = `${norm(title)}|${e.categoryId ?? ''}`;
    const d = new Date(e.start);
    let hd = Math.abs(d.getHours() - hour);
    hd = Math.min(hd, 24 - hd);
    const score = Math.exp(-age / 10) + (hd <= 1 ? 0.8 : hd <= 3 ? 0.3 : 0) + (d.getDay() === dow ? 0.2 : 0);
    const prev = map.get(key);
    if (!prev) map.set(key, { key, title, categoryId: e.categoryId, data: e.data, tags: e.tags, ...(e.projectId ? { projectId: e.projectId } : {}), score, last: e.start });
    else {
      prev.score += score * 0.6;
      // The details of the most recent session win, whatever order entries arrive in.
      if (e.start > prev.last) {
        prev.last = e.start;
        prev.data = e.data;
        prev.tags = e.tags;
        if (e.projectId) prev.projectId = e.projectId;
        else delete prev.projectId;
      }
    }
  }
  return [...map.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Most recent non-empty value of each carried field in a category, to prefill the next entry.
 * A page range continues where the last session ended.
 */
export function rememberedData(entries: Entry[], category: Category | undefined, fields: FieldDef[] = category?.fields ?? []): FieldData {
  if (!category) return {};
  const out: FieldData = {};
  const sorted = [...entries].filter((e) => !e.deleted && e.categoryId === category.id).sort((a, b) => b.start - a.start);
  for (const f of fields) {
    if (!isCarried(f)) continue;
    const hit = sorted.find((e) => !isEmptyValue(e.data[f.key]));
    if (hit) out[f.key] = hit.data[f.key];
  }
  return carryForward({ fields }, out);
}

/** Earlier values for a text-like field, most recent first, for autocomplete. Respects the field's data source. */
export function valueSuggestions(entries: Entry[], categoryId: ID | null, field: FieldDef, query: string, limit = 6): string[] {
  const q = norm(query);
  const own = sourceValues(entries, categoryId, { ...field, source: field.source === 'field' ? 'field' : 'history' });
  const extra = field.source === 'field' ? sourceValues(entries, categoryId, { ...field, source: 'history' }) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...own, ...extra]) {
    const k = norm(item);
    if (!k || seen.has(k) || (q && !k.includes(q))) continue;
    seen.add(k);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export function tagSuggestions(entries: Entry[]): { name: string; count: number }[] {
  const m = new Map<string, number>();
  for (const e of entries) if (!e.deleted) for (const tsk of e.tags) m.set(tsk, (m.get(tsk) ?? 0) + 1);
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface GapSuggestion {
  title: string;
  categoryId: ID | null;
  data: FieldData;
  reason: string;
}

/** What you most likely did in an untracked gap: the same hour on earlier days, plus the neighbours. */
export function suggestForGap(entries: Entry[], gap: Gap, now: number, limit = 3): GapSuggestion[] {
  const gapHour = new Date(gap.start).getHours();
  const live = entries.filter((e) => !e.deleted && e.end !== null && e.source !== 'sample');
  const tally = new Map<string, { s: GapSuggestion; n: number }>();
  for (const e of live) {
    if (e.start >= gap.start - 1000 && endOf(e, now) <= gap.end + 1000 && e.start > gap.start - DAY) continue;
    const h = new Date(e.start).getHours();
    if (Math.abs(h - gapHour) > 1) continue;
    const key = `${norm(e.title)}|${e.categoryId ?? ''}`;
    const cur = tally.get(key);
    if (cur) cur.n++;
    else tally.set(key, { n: 1, s: { title: e.title, categoryId: e.categoryId, data: e.data, reason: t('Around this time before') } });
  }
  const out = [...tally.values()].sort((a, b) => b.n - a.n).map((x) => x.s);
  const before = live.filter((e) => e.end !== null && Math.abs((e.end as number) - gap.start) < 60_000)[0];
  if (before && !out.some((o) => o.title === before.title && o.categoryId === before.categoryId)) {
    out.unshift({ title: before.title, categoryId: before.categoryId, data: before.data, reason: t('Continue what came before') });
  }
  return out.slice(0, limit);
}
