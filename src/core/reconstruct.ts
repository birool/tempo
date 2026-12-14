import { t } from '../i18n';
import { fold, matchActivity, usualFromLibrary } from './activities';
import { matchCategory } from './parse';
import { HOUR, MIN, addDays, dayChange, startOfDay } from './time';
import { TURKISH_FILLER, normalizeTurkish, trimTurkishVerb } from './turkish';
import type { Category, Entry, ID } from './types';

/**
 * Day reconstruction: turn "I left home around 11:30, went to the mosque, visited the hospital, had breakfast, then the
 * dentist, and got home about 17:30" into a proposed timeline. Pure and offline.
 *
 * It never pretends to know more than was said. Every boundary is marked:
 *   stated    the person gave this exact time
 *   approx    the person said "around" / "about"
 *   suggested Tempo filled it in (spread between the times that were given, using how long such things usually take)
 * and the interface shows the difference. Nothing is saved until the person confirms.
 */

export type Basis = 'stated' | 'approx' | 'suggested';

export interface Proposed {
  id: string;
  title: string;
  categoryId: ID | null;
  projectId?: ID;
  start: number;
  end: number;
  startBasis: Basis;
  endBasis: Basis;
  /** The words this came from. */
  text: string;
}

export interface Reconstruction {
  items: Proposed[];
  /** Plain-language remarks: what was skipped, what could not be placed. */
  notes: string[];
}

export interface Context {
  day: number;
  now: number;
  categories: Category[];
  entries: Entry[];
}

/* ---------- reading the text ---------- */

interface Seg {
  title: string;
  text: string;
  s?: number;
  e?: number;
  sb?: Basis;
  eb?: Basis;
  /** Duration said in words ("for 40 minutes"). */
  d?: number;
}

const APPROX = /^(?:around|about|approx(?:imately)?\.?|roughly|~)$/i;
const TIME_RE = /(?:\b(around|about|approx(?:imately)?\.?|roughly|at|by|until|till|since|from|to)\s+|(~)\s*)?(?<![\d:.])(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d:]|\s*(?:min|mins|minutes?|hours?|hrs?|h\b|m\b|st\b|nd\b|rd\b|th\b|%|km|kg))/gi;
const DUR_RE = /(?:\bfor\s+|\btook\s+|\babout\s+|\baround\s+)?(?:(\d+(?:[.,]\d+)?)|(an?)|(half an?))\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i;
const FILLER = new Set(['did', 'done', 'it', 'that', 'there', 'here', 'and', 'ok', 'then', 'so', 'also', 'which', 'i', 'we', 'was', 'were', 'the', 'a', ...TURKISH_FILLER]);

interface Tok { index: number; end: number; h: number; m: number; ap?: string; pre: string; approx: boolean; explicit: boolean; raw: string }

function timeTokens(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(TIME_RE)) {
    const pre = (m[1] ?? (m[2] ? '~' : '')).toLowerCase();
    const h = Number(m[3]);
    const min = m[4] !== undefined ? Number(m[4]) : 0;
    const ap = m[5]?.toLowerCase().replace(/\./g, '');
    const explicit = m[4] !== undefined || !!ap;
    // A bare number only counts as a time after a word that says it is one ("at 5", "until 6").
    if (!explicit && !pre) continue;
    if (!explicit && (pre === 'from' || pre === 'to') && h > 24) continue;
    if (h > 24 || min > 59 || (ap && (h < 1 || h > 12))) continue;
    out.push({ index: m.index ?? 0, end: (m.index ?? 0) + m[0].length, h, m: min, ap, pre, approx: APPROX.test(pre), explicit, raw: m[0] });
  }
  return out;
}

/** The clock time as a timestamp on `day`, moved to the afternoon when it would otherwise run backwards. */
function toTs(tsk: Tok, day: number, after: number): number {
  const d = new Date(day);
  let h = tsk.h % 24;
  if (tsk.ap) h = (tsk.h % 12) + (tsk.ap.startsWith('p') ? 12 : 0);
  d.setHours(h, tsk.m, 0, 0);
  // A time earlier than the day change (01:30 on a day that starts at 06:00) is the end of that day, so the next calendar date.
  if (h * 60 + tsk.m < dayChange()) d.setDate(d.getDate() + 1);
  let ts = d.getTime();
  if (!tsk.ap && tsk.h <= 12 && ts + 12 * HOUR <= addDays(day, 1) - 1 && ts < after) ts += 12 * HOUR;
  return ts;
}

const startRe = /^(?:left|leave|set off|headed out|started out)\b(?:\s+(?:home|the house|work|the office))?/i;
const endRe = /^(?:(?:which|and|it|that)\s+)?(?:arrived|got (?:back|home|there)|reached|came (?:back|home)|returned|was (?:back|home)|finished|ended|done)\b/i;

function clauses(text: string): string[] {
  const tsk = text
    .replace(/\s+/g, ' ')
    .replace(/\b(?:and then|after that|afterwards|next|later)\b/gi, ' | ')
    .replace(/\bthen\b/gi, ' | ')
    .replace(/\band\s+(?=(?:arrived|finished|got|reached|came|returned|left)\b)/gi, ' | ')
    // "walked to the metro and had breakfast" is two things.
    .replace(/\band\s+(?=(?:had|ate|drank|took|went|did|made|cooked|watched|read|played|called|met|talked|worked|studied|cleaned|walked|ran|drove|visited|prayed)\b)/gi, ' | ')
    .replace(/[.;\n]+/g, ' | ')
    .replace(/,(?!\d)/g, ' | ');
  return tsk.split('|').map((x) => x.trim()).filter(Boolean);
}

const cleanTitle = (s: string): string => {
  let tsk = s.replace(/\s+/g, ' ').trim().replace(/^(?:(?:and|so|but|then|also)\s+)+/i, '').replace(/^(?:i|we)\s+/i, '');
  tsk = tsk.replace(/\s*(?:around|about|approx\.?|roughly|~|at|by|until|till|since|from|to|for|of)\s*$/i, '').replace(/^[+\-–—\s]+|[+\-–—\s]+$/g, '');
  tsk = trimTurkishVerb(tsk);
  return tsk.charAt(0).toLocaleUpperCase('tr') + tsk.slice(1, 60);
};

const isFiller = (s: string): boolean => !s.trim() || s.toLowerCase().split(/\s+/).every((w) => FILLER.has(fold(w)) || !fold(w));

function durationMs(text: string): { ms: number; cut: [number, number] } | null {
  const m = DUR_RE.exec(text);
  if (!m) return null;
  const unit = m[4].toLowerCase();
  const hours = unit.startsWith('h');
  const n = m[3] ? 0.5 : m[2] ? 1 : Number(m[1].replace(',', '.'));
  if (!(n > 0)) return null;
  // "about 12:00" is a time, not a duration: a duration needs its unit right after the number.
  return { ms: n * (hours ? HOUR : MIN), cut: [m.index, m.index + m[0].length] };
}

export function readSegments(rawText: string, day: number, notes: string[]): { segs: Seg[] } {
  const text = normalizeTurkish(rawText);
  const segs: Seg[] = [];
  let last = startOfDay(day);
  let pendingStart: { ts: number; basis: Basis } | null = null;
  let pendingEnd = false;
  const stamp = (tsk: Tok): number => {
    const ts = toTs(tsk, day, last);
    last = Math.max(last, ts);
    return ts;
  };
  const basisOf = (tsk: Tok): Basis => (tsk.approx ? 'approx' : 'stated');
  const setEnd = (seg: Seg | undefined, ts: number, b: Basis): boolean => {
    if (!seg) return false;
    seg.e = ts;
    seg.eb = b;
    return true;
  };

  for (const raw of clauses(text)) {
    const clause = raw.replace(/^(?:(?:and|so|but|also)\s+)+/i, '').replace(/^(?:i|we)\s+/i, '').trim();
    if (!clause) continue;
    const toks = timeTokens(clause);
    const tail = segs[segs.length - 1];

    // "about 12:00" on its own: the time of the thing just before it (or the end of an arrival that had no time).
    const stripped = toks.reduce((s, tsk) => s.replace(tsk.raw, ' '), clause);
    if (toks.length === 1 && isFiller(stripped)) {
      const ts = stamp(toks[0]);
      if (tail && tail.e === undefined && (tail.s === undefined || ts > tail.s)) setEnd(tail, ts, basisOf(toks[0]));
      else if (tail && (pendingEnd || tail.e !== undefined) && tail.s === undefined) { tail.s = ts; tail.sb = basisOf(toks[0]); }
      else pendingStart = { ts, basis: basisOf(toks[0]) };
      pendingEnd = false;
      continue;
    }

    // Left home 11:35 …: the previous thing ended and the next begins then.
    const sm = startRe.exec(clause);
    if (sm) {
      const rest = clause.slice(sm[0].length);
      const tsk = timeTokens(rest)[0];
      if (tsk) {
        const ts = stamp(tsk);
        if (tail && tail.e === undefined && (tail.s === undefined || ts > tail.s)) setEnd(tail, ts, basisOf(tsk));
        pendingStart = { ts, basis: basisOf(tsk) };
        const remainder = cleanTitle(rest.replace(tsk.raw, ' '));
        if (remainder && !isFiller(remainder) && remainder.split(' ').length >= 2) {
          segs.push({ title: remainder, text: raw, s: ts, sb: basisOf(tsk) });
          pendingStart = null;
        }
        continue;
      }
      notes.push(t('Skipped “{raw}” because it had no time.', { raw }));
      continue;
    }

    // Arrived … / finished … : an end time for the thing before, or for a new thing at that place.
    const em = endRe.exec(clause);
    if (em) {
      const rest = clause.slice(em[0].length);
      const tsk = timeTokens(rest)[0];
      if (!tsk) { pendingEnd = true; continue; }
      const ts = stamp(tsk);
      const remainder = cleanTitle(rest.replace(tsk.raw, ' ').replace(/^\s*(?:it|there|home|back)\b/i, ''));
      const meaningful = remainder && !isFiller(remainder);
      if (tail && tail.e === undefined && (tail.s === undefined || ts > tail.s)) setEnd(tail, ts, basisOf(tsk));
      else if (meaningful) segs.push({ title: remainder, text: raw, e: ts, eb: basisOf(tsk) });
      pendingEnd = false;
      continue;
    }

    // An ordinary activity, with whatever times it carries.
    const seg: Seg = { title: '', text: raw };
    let body = clause;
    const dur = durationMs(body);
    // Cut the duration out first (its number is not a time), then read the times by their text.
    if (dur) { seg.d = dur.ms; body = body.slice(0, dur.cut[0]) + ' ' + body.slice(dur.cut[1]); }
    if (toks.length >= 2) {
      const a = toks[0], b = toks[1];
      seg.s = stamp(a); seg.sb = basisOf(a);
      seg.e = stamp(b); seg.eb = basisOf(b);
      body = body.replace(b.raw, ' ').replace(a.raw, ' ');
    } else if (toks.length === 1) {
      const a = toks[0];
      const ts = stamp(a);
      if (a.pre === 'until' || a.pre === 'till' || a.pre === 'by') { seg.e = ts; seg.eb = basisOf(a); }
      else { seg.s = ts; seg.sb = basisOf(a); }
      body = body.replace(a.raw, ' ');
    }
    seg.title = cleanTitle(body);
    if (!seg.title || isFiller(seg.title)) continue;
    if (seg.s === undefined && pendingStart) { seg.s = pendingStart.ts; seg.sb = pendingStart.basis; }
    pendingStart = null;
    pendingEnd = false;
    segs.push(seg);
  }
  return { segs };
}

/* ---------- guessing what and how long ---------- */

/** Turkish forms are written without accents and matched against the folded title, with endings allowed (hastaneye, kahvaltıyı). */
const KEYWORDS: { words: RegExp; tr?: RegExp; names: string[]; minutes: number }[] = [
  { words: /\b(walk|walked|train|bus|minibus|metro|subway|tram|ferry|taxi|uber|drive|drove|commute|flight|flew|travel|trip|ride|rode|cycle)\b/i, tr: /\b(?:otobus|minibus|dolmus|metro|marmaray|tramvay|vapur|taksi|yuru|yolculuk|bisiklet|ucak|araba)\w*/, names: ['travel', 'commute', 'transport'], minutes: 30 },
  { words: /\b(breakfast|lunch|dinner|brunch|eat|ate|meal|coffee|tea|snack)\b/i, tr: /\b(?:kahvalti|ogle yemegi|aksam yemegi|yemek|yedim|cay|kahve|atistirmalik|corba)\w*/, names: ['meals', 'food', 'eating', 'rest', 'personal'], minutes: 30 },
  { words: /\b(pray|prayer|mosque|church|temple|worship)\b/i, tr: /\b(?:namaz|cami|mescit|ezan|dua)\w*/, names: ['prayer', 'spiritual', 'religion', 'personal'], minutes: 15 },
  { words: /\b(dentist|teeth|dental)\b/i, tr: /\b(?:dis|disci|dis hekimi|dis doktoru)\b/, names: ['health', 'medical', 'personal'], minutes: 60 },
  { words: /\b(hospital|doctor|clinic|pharmacy|appointment|checkup|check-up)\b/i, tr: /\b(?:hastane|doktor|klinik|eczane|randevu|muayene|saglik ocagi)\w*/, names: ['health', 'medical', 'personal'], minutes: 45 },
  { words: /\b(shop|shopping|market|grocery|groceries|errand|errands)\b/i, tr: /\b(?:market|alisveris|pazar|bakkal)\w*/, names: ['shopping', 'errands', 'household', 'personal'], minutes: 45 },
  { words: /\b(wc|toilet|bathroom|shower|wake|woke|dress|dressed)\b/i, tr: /\b(?:wc|tuvalet|banyo|dus|uyan|giyin|hazirlan)\w*/, names: ['personal', 'rest', 'household'], minutes: 15 },
  { words: /\b(meeting|call|standup|sync)\b/i, tr: /\b(?:toplanti|gorusme|arama)\w*/, names: ['meetings', 'work'], minutes: 30 },
  { words: /\b(read|reading|book)\b/i, tr: /\b(?:oku|kitap)\w*/, names: ['reading'], minutes: 45 },
  { words: /\b(run|ran|gym|workout|exercise|yoga|swim)\b/i, tr: /\b(?:kosu|spor|yuzme|yoga|antrenman)\w*/, names: ['exercise', 'health'], minutes: 45 },
  { words: /\b(work|worked|code|coding|email|emails|write|wrote)\b/i, tr: /\b(?:calis|kod|mail|toplanti)\w*/, names: ['work'], minutes: 60 },
  { words: /\b(sleep|nap|rest|relax)\b/i, tr: /\b(?:uyku|uyu|dinlen|rahatla)\w*/, names: ['rest'], minutes: 30 },
];

const words = (s: string): string[] => fold(s).split(' ').filter((w) => w.length > 2 && !FILLER.has(w));

/** What this person has called similar things before: the best match by shared words. */
function learned(title: string, entries: Entry[]): { categoryId: ID | null; projectId?: ID; minutes?: number } | null {
  const mine = new Set(words(title));
  if (!mine.size) return null;
  let best: { score: number; e: Entry } | null = null;
  const durations: number[] = [];
  for (const e of entries) {
    if (e.deleted || e.inbox || !e.title.trim() || e.end === null || e.source === 'sample') continue;
    const theirs = words(e.title);
    const shared = theirs.filter((w) => mine.has(w)).length;
    if (!shared) continue;
    const score = shared / Math.max(theirs.length, mine.size);
    if (score >= 0.5) durations.push((e.end - e.start) / MIN);
    if (!best || score > best.score || (score === best.score && e.start > best.e.start)) best = { score, e };
  }
  if (!best || best.score < 0.5) return null;
  durations.sort((a, b) => a - b);
  const minutes = durations.length >= 3 ? durations[Math.floor(durations.length / 2)] : undefined;
  return { categoryId: best.e.categoryId, ...(best.e.projectId ? { projectId: best.e.projectId } : {}), ...(minutes ? { minutes } : {}) };
}

const keywordHit = (k: { words: RegExp; tr?: RegExp }, title: string): boolean => k.words.test(title) || (!!k.tr && k.tr.test(fold(title)));

export function guessCategory(title: string, categories: Category[], entries: Entry[]): { categoryId: ID | null; projectId?: ID } {
  // What the person has named in their library comes first, then what they have logged before, then plain keywords.
  const lib = matchActivity(categories, title);
  if (lib && lib.kind !== 'close') return { categoryId: lib.category.id };
  const l = learned(title, entries);
  if (l?.categoryId) return { categoryId: l.categoryId, ...(l.projectId ? { projectId: l.projectId } : {}) };
  for (const k of KEYWORDS) {
    if (!keywordHit(k, title)) continue;
    for (const n of k.names) {
      const c = matchCategory(n, categories);
      if (c) return { categoryId: c.id };
    }
  }
  return { categoryId: null };
}

/** How long such a thing usually takes: from what this person has logged, else a plain default. In ms. */
export function usualLength(title: string, entries: Entry[], categories: Category[] = []): number {
  const lib = usualFromLibrary(categories, title);
  if (lib) return lib;
  const l = learned(title, entries);
  if (l?.minutes) return l.minutes * MIN;
  for (const k of KEYWORDS) if (keywordHit(k, title)) return k.minutes * MIN;
  return 30 * MIN;
}

/* ---------- putting times on everything ---------- */

export function reconstruct(text: string, ctx: Context): Reconstruction {
  const notes: string[] = [];
  const { segs } = readSegments(text, ctx.day, notes);
  if (!segs.length) {
    return { items: [], notes: [...notes, t('Nothing to place yet. Say what you did in order, with a time or two, like “left home around 11:30, went to the mosque, had breakfast, home by 17:30”.')] };
  }
  const n = segs.length;
  // One timeline of boundaries: s0 e0 s1 e1 …  (a gap between one end and the next start is allowed when both were said)
  const T: (number | undefined)[] = [];
  const B: Basis[] = [];
  segs.forEach((g, i) => {
    T.push(g.s, g.e);
    B.push(g.sb ?? 'suggested', g.eb ?? 'suggested');
    void i;
  });
  // An end that was not said is the next start, and the other way round.
  for (let i = 0; i < n - 1; i++) {
    const e = 2 * i + 1;
    const s = 2 * i + 2;
    if (T[e] === undefined && T[s] !== undefined) { T[e] = T[s]; B[e] = B[s]; }
    else if (T[s] === undefined && T[e] !== undefined) { T[s] = T[e]; B[s] = B[e]; }
  }
  // A start and a duration give an end; an end and a duration give a start.
  segs.forEach((g, i) => {
    if (g.d === undefined) return;
    if (T[2 * i] !== undefined && T[2 * i + 1] === undefined) { T[2 * i + 1] = (T[2 * i] as number) + g.d; B[2 * i + 1] = 'approx'; }
    else if (T[2 * i + 1] !== undefined && T[2 * i] === undefined) { T[2 * i] = (T[2 * i + 1] as number) - g.d; B[2 * i] = 'approx'; }
  });
  const known = T.map((v, i) => (v !== undefined ? i : -1)).filter((i) => i >= 0);
  if (!known.length) {
    return { items: [], notes: [...notes, t('There were no times to build from. Add at least one, like “around 11:30”, and Tempo will space the rest out.')] };
  }
  const usual = segs.map((g) => g.d ?? usualLength(g.title, ctx.entries, ctx.categories));
  const W = (k: number): number => (k % 2 === 0 ? usual[k / 2] : 0);
  const dayStart = startOfDay(ctx.day);
  const dayEnd = addDays(dayStart, 1);
  const cap = ctx.now >= dayStart && ctx.now < dayEnd ? ctx.now : dayEnd;

  // Between two known boundaries, share the time out by how long each thing usually takes.
  for (let a = 0; a < known.length - 1; a++) {
    const i = known[a], j = known[a + 1];
    if (j - i < 2) continue;
    const lo = T[i] as number, hi = T[j] as number;
    let total = 0;
    for (let k = i; k < j; k++) total += W(k);
    let acc = 0;
    for (let k = i; k < j - 1; k++) {
      acc += W(k);
      T[k + 1] = hi > lo ? lo + (total > 0 ? (hi - lo) * (acc / total) : ((hi - lo) * (k - i + 1)) / (j - i)) : lo;
      B[k + 1] = 'suggested';
    }
  }
  // Before the first known boundary, work backwards; after the last, forwards (never past now).
  for (let k = known[0] - 1; k >= 0; k--) { T[k] = (T[k + 1] as number) - W(k); B[k] = 'suggested'; }
  for (let k = known[known.length - 1] + 1; k < T.length; k++) {
    T[k] = Math.min((T[k - 1] as number) + W(k - 1), Math.max(cap, T[k - 1] as number));
    B[k] = 'suggested';
  }

  const items: Proposed[] = [];
  segs.forEach((g, i) => {
    let s = Math.round((T[2 * i] as number) / MIN) * MIN;
    let e = Math.round((T[2 * i + 1] as number) / MIN) * MIN;
    const stated = (b: Basis) => b !== 'suggested';
    if (stated(B[2 * i])) s = T[2 * i] as number;
    if (stated(B[2 * i + 1])) e = T[2 * i + 1] as number;
    if (e <= s) {
      notes.push(t('“{title}” could not be placed because its times run backwards. Check the order.', { title: g.title }));
      return;
    }
    const guess = guessCategory(g.title, ctx.categories, ctx.entries);
    items.push({ id: `r${i}`, title: g.title, categoryId: guess.categoryId, ...(guess.projectId ? { projectId: guess.projectId } : {}), start: s, end: e, startBasis: B[2 * i], endBasis: B[2 * i + 1], text: g.text });
  });
  if (items.some((x) => x.startBasis === 'suggested' || x.endBasis === 'suggested')) notes.push(t('Times marked “suggested” were spaced out between the ones you gave. Change any of them.'));
  return { items, notes };
}

/** The entry to save for a proposal. Estimated unless the person said they are sure of the times. */
export function entryFromProposal(p: Proposed, id: string, now: number, sure: boolean): Entry {
  return {
    id, title: p.title, categoryId: p.categoryId, tags: [], start: p.start, end: p.end, pauses: [], data: {}, note: '',
    source: 'capture', ...(sure ? {} : { certainty: 'estimated' as const }), ...(p.projectId ? { projectId: p.projectId } : {}), createdAt: now, updatedAt: now,
  };
}

/** Is every boundary something the person actually said, with no "around" and nothing filled in? */
export const isFirm = (p: Proposed): boolean => p.startBasis === 'stated' && p.endBasis === 'stated';
