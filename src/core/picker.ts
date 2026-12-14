import { t } from '../i18n';
import { fold, libraryOf } from './activities';
import { COMMON, hourWeight, windowHours } from './catalog';
import { suggestStarts } from './suggest';
import { buildThreads } from './threads';
import type { Category, Entry, FieldData, ID } from './types';

export type PickSource = 'yours' | 'library' | 'common';

/** One thing that can be picked: a title with its category, where it came from, and what it usually looks like. */
export interface PickItem {
  key: string;
  title: string;
  /** Category the person already has, or null when only the name is known. */
  categoryId: ID | null;
  categoryName: string;
  source: PickSource;
  typicalMin?: number;
  data?: FieldData;
  tags?: string[];
  projectId?: ID;
  score: number;
  reason: string;
}

export interface PickerResult {
  /** The best few for this moment: yours first, the general set filling in. */
  suggested: PickItem[];
  /** The general set by category, for browsing. */
  groups: { category: string; items: PickItem[] }[];
  /** What the typed text matches, best first. */
  matches: PickItem[];
  /** The typed text as a new activity when nothing matches it exactly. */
  custom: string | null;
}

const byName = (categories: Category[], name: string): Category | undefined => {
  const f = fold(name);
  return categories.find((c) => !c.deleted && fold(c.name) === f);
};

const commonItems = (categories: Category[], hour: number, lang: 'en' | 'tr'): PickItem[] =>
  COMMON.map((a) => {
    const cat = byName(categories, a.category);
    const title = lang === 'tr' ? a.tr : a.name;
    return {
      key: `common|${a.name}`, title, categoryId: cat?.id ?? null, categoryName: cat?.name ?? a.category, source: 'common' as const,
      typicalMin: a.typicalMin, score: hourWeight(a, hour) * (1 + (1 - windowHours(a) / 24)), reason: t('Common at this time of day'),
    };
  });

const terms = (a: (typeof COMMON)[number]): string[] => [a.name, a.tr, ...(a.aliases ?? [])].map(fold);

/**
 * What to offer when someone starts or adds something. What they have actually done leads, because it is theirs;
 * their own activity library comes next; the general set of everyday activities fills in, weighted by the hour.
 */
export function pickerItems(entries: Entry[], categories: Category[], now: number, opts: { lang?: 'en' | 'tr'; query?: string; after?: string } = {}): PickerResult {
  const lang = opts.lang ?? 'en';
  const hour = new Date(now).getHours();
  const catName = (id: ID | null): string => categories.find((c) => c.id === id)?.name ?? '';

  const yours: PickItem[] = suggestStarts(entries, now, 24).map((s) => ({
    key: `yours|${s.key}`, title: s.title || catName(s.categoryId), categoryId: s.categoryId, categoryName: catName(s.categoryId), source: 'yours' as const,
    data: s.data, tags: s.tags, ...(s.projectId ? { projectId: s.projectId } : {}), score: 2 + s.score, reason: t('From your own days'),
  }));
  // What has tended to come next, so the likeliest follow-up is first when something has just ended or is about to.
  const next: PickItem[] = opts.after
    ? usualNext(entries, opts.after).map((n) => ({
        key: `yours|next|${fold(n.title)}`, title: n.title, categoryId: n.categoryId, categoryName: catName(n.categoryId), source: 'yours' as const,
        data: n.data, tags: n.tags, ...(n.projectId ? { projectId: n.projectId } : {}), score: 6 + n.count / 100, reason: t('After “{after}” you usually do this ({count} times)', { after: opts.after, count: n.count }),
      }))
    : [];
  const library: PickItem[] = libraryOf(categories).map(({ category, activity }) => ({
    key: `library|${category.id}|${activity.id}`, title: activity.name, categoryId: category.id, categoryName: category.name, source: 'library' as const,
    ...(activity.typicalMin ? { typicalMin: activity.typicalMin } : {}), score: 0.9, reason: t('In your activity library'),
  }));
  const common = commonItems(categories, hour, lang);

  const seen = new Set<string>();
  const merged: PickItem[] = [];
  for (const item of [...next, ...yours, ...library, ...common].sort((a, b) => b.score - a.score)) {
    const k = fold(item.title);
    if (!k) continue;
    // The general name in either language counts as the same thing, so "Lunch" never sits beside "Öğle yemeği".
    const twin = COMMON.find((a) => terms(a).includes(k));
    const keys = [k, ...(twin ? terms(twin).slice(0, 2) : [])];
    if (keys.some((x) => seen.has(x))) continue;
    for (const x of keys) seen.add(x);
    merged.push(item);
  }

  // Never more than five of "yours" in the short list, so the general set can still show something new.
  const suggested: PickItem[] = [];
  let mine = 0;
  for (const m of merged) {
    if (m.score < 0.3) continue;
    if (m.source === 'yours' && ++mine > 5) continue;
    suggested.push(m);
    if (suggested.length >= 8) break;
  }

  const groups: PickerResult['groups'] = [];
  for (const item of common) {
    const g = groups.find((x) => x.category === item.categoryName);
    if (g) g.items.push(item);
    else groups.push({ category: item.categoryName, items: [item] });
  }

  const q = fold(opts.query ?? '');
  let matches: PickItem[] = [];
  let custom: string | null = null;
  if (q) {
    const threadItems: PickItem[] = buildThreads(entries).map((tsk) => ({
      key: `yours|${tsk.key}`, title: tsk.title, categoryId: tsk.categoryId, categoryName: catName(tsk.categoryId), source: 'yours' as const,
      data: tsk.last.data, tags: tsk.last.tags, ...(tsk.last.projectId ? { projectId: tsk.last.projectId } : {}), score: 2, reason: t('From your own days'),
    }));
    const rank = (item: PickItem): number => {
      const common1 = COMMON.find((a) => fold(a.name) === fold(item.title) || fold(a.tr) === fold(item.title));
      const names = [fold(item.title), ...(common1 ? terms(common1) : [])];
      if (names.some((n) => n === q)) return 4;
      if (names.some((n) => n.startsWith(q))) return 3;
      if (names.some((n) => n.split(' ').some((w) => w.startsWith(q)))) return 2.5;
      if (names.some((n) => n.includes(q))) return 2;
      return 0;
    };
    const seenQ = new Set<string>();
    matches = [...threadItems, ...merged, ...common]
      .map((i) => ({ i, r: rank(i) }))
      .filter((x) => x.r > 0)
      .sort((a, b) => b.r - a.r || b.i.score - a.i.score)
      .map((x) => x.i)
      .filter((i) => {
        const k = fold(i.title);
        if (seenQ.has(k)) return false;
        seenQ.add(k);
        return true;
      })
      .slice(0, 6);
    const exact = matches.some((m) => fold(m.title) === q);
    custom = exact ? null : (opts.query ?? '').trim();
  }
  return { suggested, groups, matches, custom };
}

/** The everyday activity a typed title is exactly (in English or Turkish), so it can be started with a sensible category. */
export function commonMatch(categories: Category[], title: string): PickItem | null {
  const k = fold(title);
  if (!k) return null;
  const a = COMMON.find((x) => terms(x).includes(k));
  if (!a) return null;
  const cat = byName(categories, a.category);
  return { key: `common|${a.name}`, title: title.trim(), categoryId: cat?.id ?? null, categoryName: cat?.name ?? a.category, source: 'common', typicalMin: a.typicalMin, score: 1, reason: t('Everyday activity') };
}

export interface NextUp {
  title: string;
  categoryId: ID | null;
  data: FieldData;
  tags: string[];
  projectId?: ID;
  count: number;
}

/**
 * What has followed this activity before: entries that began within 20 minutes of it ending, seen at least twice.
 * Two sightings are a habit worth offering; one is a coincidence.
 */
export function usualNext(entries: Entry[], title: string, limit = 2): NextUp[] {
  const k = fold(title);
  if (!k) return [];
  const done = entries.filter((e) => !e.deleted && e.source !== 'sample' && e.end !== null).sort((a, b) => a.start - b.start);
  const seen = new Map<string, NextUp>();
  for (let i = 0; i < done.length - 1; i++) {
    const a = done[i];
    if (fold(a.title) !== k) continue;
    const b = done.slice(i + 1).find((x) => x.start >= (a.end as number) - 2 * 60_000);
    if (!b || b.start - (a.end as number) > 20 * 60_000 || fold(b.title) === k || !fold(b.title)) continue;
    const key = fold(b.title);
    const cur = seen.get(key);
    seen.set(key, { title: b.title, categoryId: b.categoryId, data: b.data, tags: b.tags, ...(b.projectId ? { projectId: b.projectId } : {}), count: (cur?.count ?? 0) + 1 });
  }
  return [...seen.values()].filter((x) => x.count >= 2).sort((a, b) => b.count - a.count).slice(0, limit);
}
