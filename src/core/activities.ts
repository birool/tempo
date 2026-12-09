import type { Activity, Category, Entry, ID } from './types';
import { MIN, activeMs } from './time';

/**
 * The activity library: the things you do often, named once.
 *
 * Entries stay free text. What changes is that Tempo recognises what a title means: "Namz", "namaz" and
 * "İkindi namazı" are one activity, which has a category, a usual length and perhaps a "rest" flag (sleep).
 * Matching ignores case and accents, so Turkish letters never get in the way of finding something again.
 * Pure functions only; the interface and the store call these.
 */

/* ---------- text ---------- */

const LETTERS: Record<string, string> = {
  'ı': 'i', 'İ': 'i', 'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g', 'ç': 'c', 'Ç': 'c', 'ö': 'o', 'Ö': 'o', 'ü': 'u', 'Ü': 'u',
  'â': 'a', 'Â': 'a', 'î': 'i', 'Î': 'i', 'û': 'u', 'Û': 'u',
};

/** Lower case, no accents, Turkish letters folded to their plain forms, punctuation reduced to single spaces. */
export function fold(text: string): string {
  return text
    .replace(/[ıİşŞğĞçÇöÖüÜâÂîÎûÛ]/g, (c) => LETTERS[c] ?? c)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Edit distance, giving up above `cap` (returns cap + 1). */
export function distance(a: string, b: string, cap = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** A word in a title matches a word of a term when equal, or when it is the term plus a short ending ("namazı" for "namaz"). */
const sameWord = (word: string, term: string): boolean => word === term || (term.length >= 4 && word.startsWith(term) && word.length - term.length <= 3);

/** The term's words appear one after another in the title's words. */
function containsPhrase(titleWords: string[], termWords: string[]): boolean {
  if (!termWords.length || termWords.length > titleWords.length) return false;
  for (let i = 0; i + termWords.length <= titleWords.length; i++) {
    if (termWords.every((t, k) => sameWord(titleWords[i + k], t))) return true;
  }
  return false;
}

/** How far apart two whole titles may be and still count as the same spelling mistake. */
const slack = (len: number): number => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

/* ---------- built-in rest ---------- */

/** Sleep is recognised without any setup, in English and Turkish. A library entry with the same words takes over. */
const BUILTIN_REST = ['sleep', 'sleeping', 'nap', 'napping', 'uyku', 'uyumak', 'uyudum', 'uyuma', 'uyuyakaldim'];

/* ---------- matching ---------- */

export interface ActivityRef {
  category: Category;
  activity: Activity;
}

export type MatchKind = 'name' | 'alias' | 'word' | 'close';

export interface ActivityMatch extends ActivityRef {
  kind: MatchKind;
}

interface Term {
  ref: ActivityRef;
  folded: string;
  words: string[];
  isName: boolean;
}

export function libraryOf(categories: Category[]): ActivityRef[] {
  const out: ActivityRef[] = [];
  for (const category of categories) {
    if (category.deleted) continue;
    for (const activity of category.activities ?? []) out.push({ category, activity });
  }
  return out;
}

const termsOf = (refs: ActivityRef[]): Term[] =>
  refs.flatMap((ref) =>
    [ref.activity.name, ...ref.activity.aliases]
      .map((t, i) => ({ ref, folded: fold(t), isName: i === 0 }))
      .filter((t) => t.folded)
      .map((t) => ({ ...t, words: t.folded.split(' ') })),
  );

/**
 * What a title is. An exact name or alias wins, then a title that contains one ("İkindi namazı" contains
 * "namaz"), then one that is a small typo away ("namz"). Null when it is not in the library.
 */
export function matchActivity(categories: Category[], title: string): ActivityMatch | null {
  const f = fold(title);
  if (!f) return null;
  const terms = termsOf(libraryOf(categories));
  if (!terms.length) return null;
  const words = f.split(' ');
  let best: { m: ActivityMatch; score: number } | null = null;
  const offer = (t: Term, kind: MatchKind, score: number): void => {
    if (!best || score > best.score) best = { m: { ...t.ref, kind }, score };
  };
  for (const t of terms) {
    if (t.folded === f) offer(t, t.isName ? 'name' : 'alias', 1000);
    else if (containsPhrase(words, t.words)) offer(t, 'word', 500 + t.folded.length);
    else if (f.length >= 4 && distance(f, t.folded, slack(f.length)) <= slack(f.length)) offer(t, 'close', 100);
  }
  return best ? (best as { m: ActivityMatch; score: number }).m : null;
}

/** Whether an entry is rest (sleep). The library decides first, so "Sleep research" can be work. */
export function restChecker(categories: Category[]): (e: Pick<Entry, 'title'>) => boolean {
  const cache = new Map<string, boolean>();
  return (e) => {
    const f = fold(e.title);
    if (!f) return false;
    const hit = cache.get(f);
    if (hit !== undefined) return hit;
    const m = matchActivity(categories, e.title);
    let rest: boolean;
    if (m && m.kind !== 'close') rest = !!m.activity.rest;
    else {
      const words = f.split(' ');
      rest = words.length <= 3 && BUILTIN_REST.some((r) => containsPhrase(words, [r]));
    }
    cache.set(f, rest);
    return rest;
  };
}

/** The usual length of an activity the title names, in ms, if the library knows one. */
export function usualFromLibrary(categories: Category[], title: string): number | null {
  const m = matchActivity(categories, title);
  return m && m.kind !== 'close' && m.activity.typicalMin ? m.activity.typicalMin * MIN : null;
}

/* ---------- learning from history ---------- */

export interface ActivitySuggestion {
  /** Stable for a set of spellings, so a dismissed suggestion stays dismissed. */
  key: string;
  name: string;
  /** The other spellings found, as they were written. */
  aliases: string[];
  categoryId: ID | null;
  /** All entries that belong to it, newest first. */
  entryIds: ID[];
  /** Of those, the ones with no category at all. */
  uncategorised: ID[];
  /** Of those, the ones whose title differs from the name. */
  respelled: ID[];
  count: number;
  totalMs: number;
  typicalMin: number | null;
  rest: boolean;
}

const STOP = new Set(['with', 'and', 'the', 'for', 'ile', 'and', 'bir', 'bu', 'sonra', 'then']);

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Things you write often that the library does not know yet, with their spellings gathered. A title that
 * contains another of your titles ("İkindi namazı" and "Namaz") joins it; titles one typo apart join too.
 * Only suggestions: nothing is changed until the person accepts.
 */
export function suggestActivities(entries: Entry[], categories: Category[], now: number, opts: { minCount?: number } = {}): ActivitySuggestion[] {
  const minCount = opts.minCount ?? 3;
  const live = entries.filter((e) => !e.deleted && !e.inbox && e.source !== 'sample' && e.end !== null && fold(e.title));
  const isRest = restChecker(categories);

  // One row per distinct folded spelling.
  interface Form { folded: string; words: string[]; shown: Map<string, number>; items: Entry[] }
  const forms = new Map<string, Form>();
  for (const e of live) {
    const folded = fold(e.title);
    const f: Form = forms.get(folded) ?? { folded, words: folded.split(' '), shown: new Map<string, number>(), items: [] };
    f.shown.set(e.title.trim(), (f.shown.get(e.title.trim()) ?? 0) + 1);
    f.items.push(e);
    forms.set(folded, f);
  }
  const list = [...forms.values()];

  // Union: typo-close, or one title contains another that is itself a short title of yours.
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number): void => { parent[find(a)] = find(b); };
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const lim = Math.min(slack(a.folded.length), slack(b.folded.length));
      if (lim > 0 && distance(a.folded, b.folded, lim) <= lim) join(i, j);
      else {
        const [short, long] = a.words.length <= b.words.length ? [a, b] : [b, a];
        const sw = short.words.filter((w) => !STOP.has(w));
        if (short.folded.length >= 4 && short.words.length <= 2 && sw.length === short.words.length && short.words.length < long.words.length && containsPhrase(long.words, short.words)) join(i, j);
      }
    }
  }
  const groups = new Map<number, Form[]>();
  list.forEach((f, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), f]));

  const known = libraryOf(categories);
  const out: ActivitySuggestion[] = [];
  for (const members of groups.values()) {
    const items = members.flatMap((m) => m.items);
    if (items.length < minCount) continue;
    // The head is the title the others are built on ("Namaz" inside "İkindi namazı"), else the most written one. A typo is never the head.
    const shown = new Map<string, number>();
    for (const m of members) for (const [t, n] of m.shown) shown.set(t, (shown.get(t) ?? 0) + n);
    const rootOf = (t: string): number => {
      const words = fold(t).split(' ');
      return members.filter((m) => m.folded !== fold(t) && containsPhrase(m.words, words)).length;
    };
    const spellings = [...shown.entries()].sort((a, b) => rootOf(b[0]) * 10 + b[1] - (rootOf(a[0]) * 10 + a[1]) || a[0].length - b[0].length);
    const name = spellings[0][0];
    const aliases: string[] = [];
    for (const [t] of spellings.slice(1)) if (fold(t) !== fold(name) && !aliases.some((a) => fold(a) === fold(t))) aliases.push(t);
    // Already in the library: every spelling is covered.
    const covered = members.every((m) => known.some((k) => matchActivity(categories, m.items[0].title)?.activity.id === k.activity.id));
    if (covered) continue;
    const cats = new Map<ID, number>();
    for (const e of items) if (e.categoryId) cats.set(e.categoryId, (cats.get(e.categoryId) ?? 0) + 1);
    const categoryId = [...cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const lengths = items.map((e) => activeMs(e, now)).filter((ms) => ms >= MIN);
    const typical = lengths.length >= 2 ? median(lengths) / MIN : null;
    const sorted = items.slice().sort((a, b) => b.start - a.start);
    out.push({
      key: members.map((m) => m.folded).sort().join('|'),
      name,
      aliases,
      categoryId,
      entryIds: sorted.map((e) => e.id),
      uncategorised: sorted.filter((e) => !e.categoryId).map((e) => e.id),
      respelled: sorted.filter((e) => e.title.trim() !== name).map((e) => e.id),
      count: items.length,
      totalMs: items.reduce((n, e) => n + activeMs(e, now), 0),
      typicalMin: typical === null ? null : typical >= 20 ? Math.round(typical / 5) * 5 : Math.max(1, Math.round(typical)),
      rest: isRest({ title: name }),
    });
  }
  // The most worth naming first: several spellings or empty categories matter more than a single clean title.
  const weight = (s: ActivitySuggestion): number => (s.rest ? 6 : 0) + s.aliases.length * 3 + s.uncategorised.length + s.count / 4 + s.totalMs / (3 * 3_600_000);
  return out.sort((a, b) => weight(b) - weight(a));
}

/** The activity a suggestion becomes. */
export const activityFromSuggestion = (s: ActivitySuggestion, id: ID): Activity => ({
  id,
  name: s.name,
  aliases: s.aliases,
  ...(s.typicalMin ? { typicalMin: s.typicalMin } : {}),
  ...(s.rest ? { rest: true } : {}),
});

/** Remove duplicate or empty aliases and ones that only repeat the name. */
export function tidyActivity(a: Activity): Activity {
  const name = a.name.trim();
  const seen = new Set<string>([fold(name)]);
  const aliases: string[] = [];
  for (const raw of a.aliases) {
    const t = raw.trim();
    const f = fold(t);
    if (!f || seen.has(f)) continue;
    seen.add(f);
    aliases.push(t);
  }
  const typical = a.typicalMin && a.typicalMin > 0 ? Math.min(Math.round(a.typicalMin), 24 * 60) : undefined;
  return { id: a.id, name, aliases, ...(typical ? { typicalMin: typical } : {}), ...(a.rest ? { rest: true } : {}) };
}
