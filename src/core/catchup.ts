import { fold, usualFromLibrary } from './activities';
import { COMMON } from './catalog';
import { commonMatch } from './picker';
import { guessCategory, usualLength, type Proposed } from './reconstruct';
import { threadKey } from './threads';
import { HOUR, MIN } from './time';
import type { Category, Entry, ID } from './types';

/**
 * Smart Catch-up after a forgotten timer. The forgotten activity gets its real length (quick buttons), then the
 * things you did afterwards are picked once and laid out one after another from where it ended. Whatever is left
 * over is simply unclassified. Nothing here saves anything: `catchUpPlan` says what Save would do, and every time
 * Tempo worked out for itself is marked as an estimate.
 */

const FIVE = 5 * MIN;
let counter = 0;
const nid = (): string => `cu${Date.now().toString(36)}${(counter++).toString(36)}`;
const minute = (t: number): number => Math.round(t / MIN) * MIN;
const weekend = (t: number): boolean => [0, 6].includes(new Date(t).getDay());

const finished = (e: Entry): number => (e.end as number) - e.start - e.pauses.reduce((n, p) => n + Math.max(0, (p.end ?? e.end ?? 0) - p.start), 0);

export interface Typical {
  ms: number;
  /** Where it came from, so the interface can say so. */
  from: 'history' | 'library' | 'general';
  /** Weekday and weekend sessions were told apart. */
  sameKindOfDay: boolean;
}

/** How long this usually takes: your own sessions (matching weekday or weekend when there are enough), then your library, then the general set. */
export function typicalFor(entries: Entry[], e: Entry, categories: Category[]): Typical | null {
  const done = entries.filter((x) => !x.deleted && x.id !== e.id && x.end !== null && x.source !== 'sample' && finished(x) >= 5 * MIN && finished(x) <= 12 * HOUR);
  const key = threadKey(e.title, e.categoryId);
  const same = e.title.trim() ? done.filter((x) => threadKey(x.title, x.categoryId) === key) : [];
  const median = (xs: Entry[]): number => {
    const v = xs.map(finished).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  if (same.length >= 3) {
    const kind = same.filter((x) => weekend(x.start) === weekend(e.start));
    if (kind.length >= 3) return { ms: median(kind), from: 'history', sameKindOfDay: true };
    return { ms: median(same), from: 'history', sameKindOfDay: false };
  }
  const lib = usualFromLibrary(categories, e.title);
  if (lib) return { ms: lib, from: 'library', sameKindOfDay: false };
  const common = commonMatch(categories, e.title);
  if (common?.typicalMin) return { ms: common.typicalMin * MIN, from: 'general', sameKindOfDay: false };
  const k = fold(e.title);
  const hit = k ? COMMON.find((a) => [a.name, a.tr, ...(a.aliases ?? [])].some((t) => fold(t) === k)) : undefined;
  return hit ? { ms: hit.typicalMin * MIN, from: 'general', sameKindOfDay: false } : null;
}

/**
 * A timer that has run well past what this takes, seen at the moment you start something else. Stricter than the
 * "still going?" card on purpose: you are moving on right now, so only a clear overrun is worth a question.
 */
export function suspiciousOnSwitch(entries: Entry[], running: Entry, categories: Category[], now: number): boolean {
  if (running.end !== null) return false;
  const elapsed = now - running.start;
  const t = typicalFor(entries, running, categories);
  const resting = /sleep|uyku|nap|şekerleme|sekerleme/i.test(running.title);
  if (resting) return elapsed >= 14 * HOUR;
  if (t) return elapsed >= Math.max(1.6 * t.ms, t.ms + 25 * MIN, 45 * MIN);
  return elapsed >= 2 * HOUR;
}


export interface SeqItem {
  id: string;
  title: string;
  categoryId: ID | null;
  projectId?: ID;
  /** Set when the choice was an existing task, so the time counts toward it and no duplicate task is made. */
  taskId?: ID;
  minutes: number;
  /** A start time the person fixed, later than the end of the one before: the gap stays unclassified. */
  startAt?: number;
  /** The person set this length (or start) themselves. */
  firm: boolean;
}

/**
 * Something that went on alongside one stretch of the reconstructed period: it overlaps a primary activity (the
 * forgotten one, or one of the items) and is never added to the period's time. It hangs off its host by id, so
 * moving or resizing the host keeps it in place; `offsetMin` is where it begins inside the host.
 */
export interface SecItem {
  id: string;
  title: string;
  categoryId: ID | null;
  projectId?: ID;
  taskId?: ID;
  /** The SeqItem it happened during, or 'origin' for the forgotten activity itself. */
  host: string;
  offsetMin: number;
  minutes: number;
  /** The person set its length or start themselves. */
  firm: boolean;
}

export interface CatchUpState {
  origin: Entry;
  now: number;
  /** The catch-up covers time up to here: now, or where the next existing entry starts. */
  limit: number;
  originMinutes: number;
  /** Did the person choose the length (a button, the slider, a number)? Otherwise it is Tempo's guess. */
  originFirm: boolean;
  /** Where the suggested length came from, for the label under the buttons. */
  usual: Typical | null;
  items: SeqItem[];
  /** One context (Café, Office) covering the whole reconstructed period, or none. */
  context: string | null;
  /** What happened alongside, if anything. Not time of its own. */
  secs: SecItem[];
}

export interface Row {
  kind: 'item' | 'gap';
  id: string;
  start: number;
  end: number;
  item?: SeqItem;
  /** Worked out by Tempo rather than set by the person. */
  estimated: boolean;
  /** False when there is no room left for it before `limit`. */
  fits: boolean;
}

export interface SecRow {
  id: string;
  sec: SecItem;
  /** Title of what it happened during, for the label. */
  hostTitle: string;
  start: number;
  end: number;
  estimated: boolean;
  fits: boolean;
}

export interface Layout {
  originEnd: number;
  rows: Row[];
  /** Secondary activities laid over the rows. Never part of the period's time. */
  secRows: SecRow[];
  /** Messages about what does not fit, in plain words. */
  problems: string[];
  ok: boolean;
}

const round5 = (min: number): number => Math.max(5, Math.round(min / 5) * 5);

/** The first entry that already exists after this timer began: the catch-up stops there so nothing recorded is touched. */
export function catchUpLimit(entries: Entry[], origin: Entry, now: number): number {
  const next = entries
    .filter((x) => !x.deleted && x.id !== origin.id && x.source !== 'sample' && x.start > origin.start && x.start < now)
    .sort((a, b) => a.start - b.start)[0];
  return next ? next.start : now;
}

export function startCatchUp(entries: Entry[], origin: Entry, categories: Category[], now: number): CatchUpState {
  const limit = catchUpLimit(entries, origin, now);
  const usual = typicalFor(entries, origin, categories);
  const room = Math.floor((limit - origin.start) / MIN);
  const guess = usual ? Math.round(usual.ms / MIN) : 30;
  return { origin, now, limit, originMinutes: Math.max(1, Math.min(guess, room)), originFirm: false, usual, items: [], context: null, secs: [] };
}

/** Quick length buttons: the ones that fit before the limit, plus the usual length when it differs. */
export function lengthOptions(st: CatchUpState): number[] {
  const room = Math.floor((st.limit - st.origin.start) / MIN);
  const base = [5, 10, 15, 20, 30, 45, 60].filter((m) => m < room);
  const usual = st.usual ? Math.round(st.usual.ms / MIN) : null;
  return usual && usual < room && !base.includes(usual) ? [...base, usual].sort((a, b) => a - b) : base;
}

export function setOriginMinutes(st: CatchUpState, minutes: number): CatchUpState {
  const room = Math.floor((st.limit - st.origin.start) / MIN);
  const m = Math.max(1, Math.min(Math.round(minutes), room));
  return m === st.originMinutes && st.originFirm ? st : { ...st, originMinutes: m, originFirm: true };
}

export interface NewItem {
  title: string;
  categoryId: ID | null;
  projectId?: ID;
  taskId?: ID;
  /** A length already known for it (a task's estimate, the usual length of an everyday activity). */
  minutes?: number;
}

/** Add what happened next, at the end of the sequence, with its usual length. */
export function addItem(st: CatchUpState, n: NewItem, entries: Entry[], categories: Category[]): CatchUpState {
  const minutes = round5(n.minutes ?? usualLength(n.title, entries, categories) / MIN);
  const item: SeqItem = { id: nid(), title: n.title, categoryId: n.categoryId, minutes, firm: false, ...(n.projectId ? { projectId: n.projectId } : {}), ...(n.taskId ? { taskId: n.taskId } : {}) };
  return { ...st, items: [...st.items, item] };
}

/** Taking an activity out takes what happened during it along, so nothing is left pointing at time that is gone. */
export const removeItem = (st: CatchUpState, id: string): CatchUpState => ({ ...st, items: st.items.filter((x) => x.id !== id), secs: st.secs.filter((x) => x.host !== id) });

export function moveItem(st: CatchUpState, id: string, by: -1 | 1): CatchUpState {
  const i = st.items.findIndex((x) => x.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= st.items.length) return st;
  const items = [...st.items];
  [items[i], items[j]] = [items[j], items[i]];
  // A fixed start belongs to a place in the day, not to the activity, so it stays where it was.
  return { ...st, items: items.map((x, k) => ({ ...x, ...(st.items[k]?.startAt ? { startAt: st.items[k].startAt } : { startAt: undefined }) })) };
}

/** Longer or shorter by a few minutes. Everything after it moves along; at least five minutes stay. */
export function changeMinutes(st: CatchUpState, id: string, delta: number): CatchUpState {
  return { ...st, items: st.items.map((x) => (x.id === id ? { ...x, minutes: Math.max(5, x.minutes + delta), firm: true } : x)) };
}

export function setItemMinutes(st: CatchUpState, id: string, minutes: number): CatchUpState {
  return { ...st, items: st.items.map((x) => (x.id === id ? { ...x, minutes: Math.max(1, Math.round(minutes)), firm: true } : x)) };
}

/**
 * Tap a start time and nudge it. Later than where the one before ends: the gap stays as unclassified time and the
 * start is remembered. Earlier: the one before gets shorter (never below five minutes) rather than overlapping.
 */
export function shiftStart(st: CatchUpState, id: string, by: number): CatchUpState {
  const lay = layout(st);
  const row = lay.rows.find((r) => r.item?.id === id);
  const i = st.items.findIndex((x) => x.id === id);
  if (!row || i < 0) return st;
  const target = minute(row.start + by);
  if (by > 0) return { ...st, items: st.items.map((x) => (x.id === id ? { ...x, startAt: target, firm: true } : x)) };
  // Earlier: take the time from whatever comes before, a gap first, then the previous activity.
  const prevEnd = (() => {
    const before = lay.rows.filter((r) => r.kind === 'item' && r.item && st.items.findIndex((x) => x.id === r.item?.id) < i).at(-1);
    return before ? before.end : lay.originEnd;
  })();
  if (target >= prevEnd) return { ...st, items: st.items.map((x) => (x.id === id ? { ...x, startAt: target > prevEnd ? target : undefined, firm: true } : x)) };
  const need = prevEnd - target;
  if (i === 0) {
    // Takes the time from the forgotten activity.
    const m = st.originMinutes - Math.round(need / MIN);
    if (m < 1) return st;
    return { ...st, originMinutes: m, originFirm: true, items: st.items.map((x) => (x.id === id ? { ...x, startAt: undefined, firm: true } : x)) };
  }
  const prev = st.items[i - 1];
  const m = prev.minutes - Math.round(need / MIN);
  if (m < 5) return st;
  return { ...st, items: st.items.map((x) => (x.id === prev.id ? { ...x, minutes: m, firm: true } : x.id === id ? { ...x, startAt: undefined, firm: true } : x)) };
}

/** Where everything lands. Sequential from the end of the forgotten activity; fixed starts leave gaps; nothing passes the limit. */
export function layout(st: CatchUpState): Layout {
  const originEnd = st.origin.start + st.originMinutes * MIN;
  const rows: Row[] = [];
  const problems: string[] = [];
  let cursor = originEnd;
  let firm = st.originFirm;
  for (const it of st.items) {
    let start = cursor;
    let startFirm = firm;
    if (it.startAt !== undefined && it.startAt > cursor) {
      rows.push({ kind: 'gap', id: `gap-${it.id}`, start: cursor, end: it.startAt, estimated: false, fits: it.startAt < st.limit });
      start = it.startAt;
      startFirm = true;
    }
    const end = Math.min(start + it.minutes * MIN, st.limit);
    const fits = start + FIVE <= st.limit;
    if (!fits) problems.push(`There is no room for ${it.title} before ${new Date(st.limit).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Shorten something above it, or remove it.`);
    else if (end < start + it.minutes * MIN) problems.push(`${it.title} was cut short to end at the limit.`);
    rows.push({ kind: 'item', id: it.id, start, end: Math.max(start, end), item: it, estimated: !(startFirm && it.firm), fits });
    cursor = Math.max(cursor, end);
    firm = it.firm;
  }
  if (st.limit - cursor >= 3 * MIN) rows.push({ kind: 'gap', id: 'gap-end', start: cursor, end: st.limit, estimated: false, fits: true });
  const secRows = layoutSecondaries(st, originEnd, rows, problems);
  return { originEnd, rows, secRows, problems, ok: rows.every((r) => r.fits) && secRows.every((r) => r.fits) };
}

/** Where each secondary activity lands: inside the stretch it happened during, never past its end. */
function layoutSecondaries(st: CatchUpState, originEnd: number, rows: Row[], problems: string[]): SecRow[] {
  const out: SecRow[] = [];
  for (const sec of st.secs) {
    const host = sec.host === 'origin' ? { start: st.origin.start, end: originEnd, title: st.origin.title || 'the first activity', fits: true, estimated: !st.originFirm } : (() => {
      const r = rows.find((x) => x.item?.id === sec.host);
      return r ? { start: r.start, end: r.end, title: r.item?.title ?? '', fits: r.fits, estimated: r.estimated } : null;
    })();
    if (!host) continue;
    // If the activity it happened during got shorter, it slides back inside rather than hanging off the end.
    const hostMin = Math.floor((host.end - host.start) / MIN);
    const start = host.start + Math.max(0, Math.min(sec.offsetMin, hostMin - 1)) * MIN;
    const end = Math.min(start + sec.minutes * MIN, host.end);
    const fits = host.fits && hostMin >= 1;
    if (!fits) problems.push(`There is no room for ${sec.title} during ${host.title}. Move it, shorten it, or remove it.`);
    out.push({ id: sec.id, sec, hostTitle: host.title, start, end: Math.max(start, end), estimated: host.estimated || !sec.firm, fits });
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface CatchUpPlan {
  /** The context that covers the period, if one was named. */
  context: { title: string; start: number; end: number } | null;
  /** What happened alongside. Reported apart from `create` and `total`: it is not time of its own. */
  secondaries: { id: string; title: string; categoryId: ID | null; projectId?: ID; taskId?: ID; start: number; end: number; estimated: boolean }[];
  stopAt: number;
  originEstimated: boolean;
  create: { id: string; title: string; categoryId: ID | null; projectId?: ID; taskId?: ID; start: number; end: number; estimated: boolean }[];
  unclassified: { start: number; end: number }[];
  /** From when the forgotten timer began to the end of the last thing. */
  total: number;
}

export function catchUpPlan(st: CatchUpState): CatchUpPlan {
  const l = layout(st);
  const create: CatchUpPlan['create'] = [];
  const unclassified: CatchUpPlan['unclassified'] = [];
  for (const r of l.rows) {
    if (r.kind === 'gap') unclassified.push({ start: r.start, end: r.end });
    else if (r.item && r.fits && r.end - r.start >= MIN) {
      create.push({ id: r.item.id, title: r.item.title, categoryId: r.item.categoryId, ...(r.item.projectId ? { projectId: r.item.projectId } : {}), ...(r.item.taskId ? { taskId: r.item.taskId } : {}), start: r.start, end: r.end, estimated: r.estimated });
    }
  }
  const last = l.rows.length ? l.rows[l.rows.length - 1].end : l.originEnd;
  const secondaries: CatchUpPlan['secondaries'] = l.secRows
    .filter((r) => r.fits && r.end - r.start >= MIN)
    .map((r) => ({ id: r.sec.id, title: r.sec.title, categoryId: r.sec.categoryId, ...(r.sec.projectId ? { projectId: r.sec.projectId } : {}), ...(r.sec.taskId ? { taskId: r.sec.taskId } : {}), start: r.start, end: r.end, estimated: r.estimated }));
  const period = Math.max(last, l.originEnd);
  const context = st.context && st.context.trim() ? { title: st.context.trim(), start: st.origin.start, end: period } : null;
  return { context, secondaries, stopAt: l.originEnd, originEstimated: !st.originFirm, create, unclassified, total: Math.max(last, l.originEnd) - st.origin.start };
}

/** Add something that happened alongside an activity (by default the last one in the list). Not extra time. */
export function addSecondary(st: CatchUpState, n: NewItem, entries: Entry[], categories: Category[], host?: string): CatchUpState {
  const hostId = host ?? st.items.at(-1)?.id ?? 'origin';
  const lay = layout(st);
  const span = hostId === 'origin' ? lay.originEnd - st.origin.start : (() => { const r = lay.rows.find((x) => x.item?.id === hostId); return r ? r.end - r.start : 0; })();
  const wanted = round5(n.minutes ?? usualLength(n.title, entries, categories) / MIN);
  // Never longer than the stretch it happened during.
  const minutes = Math.max(1, Math.min(wanted, Math.floor(span / MIN) || 1));
  const sec: SecItem = { id: nid(), title: n.title, categoryId: n.categoryId, host: hostId, offsetMin: 0, minutes, firm: false, ...(n.projectId ? { projectId: n.projectId } : {}), ...(n.taskId ? { taskId: n.taskId } : {}) };
  return { ...st, secs: [...st.secs, sec] };
}

export const removeSecondary = (st: CatchUpState, id: string): CatchUpState => ({ ...st, secs: st.secs.filter((x) => x.id !== id) });

/** Longer or shorter by a few minutes. It cannot run past the end of the activity it happened during. */
export function changeSecMinutes(st: CatchUpState, id: string, delta: number): CatchUpState {
  const row = layout(st).secRows.find((r) => r.id === id);
  const sec = st.secs.find((x) => x.id === id);
  if (!row || !sec) return st;
  const host = hostSpan(st, sec.host);
  const room = host ? Math.floor((host.end - (host.start + sec.offsetMin * MIN)) / MIN) : sec.minutes;
  const minutes = Math.max(1, Math.min(sec.minutes + delta, Math.max(1, room)));
  return { ...st, secs: st.secs.map((x) => (x.id === id ? { ...x, minutes, firm: true } : x)) };
}

/** Earlier or later within the activity it happened during. Its length is kept where it fits, and shortened rather than overrun. */
export function shiftSecStart(st: CatchUpState, id: string, deltaMin: number): CatchUpState {
  const sec = st.secs.find((x) => x.id === id);
  const host = sec ? hostSpan(st, sec.host) : null;
  if (!sec || !host) return st;
  const hostMin = Math.floor((host.end - host.start) / MIN);
  const offsetMin = Math.max(0, Math.min(sec.offsetMin + deltaMin, hostMin - 1));
  const minutes = Math.max(1, Math.min(sec.minutes, hostMin - offsetMin));
  return { ...st, secs: st.secs.map((x) => (x.id === id ? { ...x, offsetMin, minutes, firm: true } : x)) };
}

/** Move it to another activity in the list. */
export function setSecHost(st: CatchUpState, id: string, host: string): CatchUpState {
  const sec = st.secs.find((x) => x.id === id);
  const span = hostSpan(st, host);
  if (!sec || !span) return st;
  const hostMin = Math.max(1, Math.floor((span.end - span.start) / MIN));
  return { ...st, secs: st.secs.map((x) => (x.id === id ? { ...x, host, offsetMin: 0, minutes: Math.min(x.minutes, hostMin), firm: true } : x)) };
}

function hostSpan(st: CatchUpState, host: string): { start: number; end: number } | null {
  const lay = layout(st);
  if (host === 'origin') return { start: st.origin.start, end: lay.originEnd };
  const r = lay.rows.find((x) => x.item?.id === host);
  return r ? { start: r.start, end: r.end } : null;
}

/** Name where it all happened, once for the whole period. Empty clears it. */
export const setContext = (st: CatchUpState, title: string | null): CatchUpState => ({ ...st, context: title && title.trim() ? title.trim().replace(/\s+/g, ' ').slice(0, 60) : null });

/** What happened alongside, one line each, for the review. These are shown apart because they add no time. */
export function secondaryLines(st: CatchUpState): { label: string; ms: number; during: string }[] {
  return layout(st).secRows.filter((r) => r.fits).map((r) => ({ label: r.sec.title, ms: r.end - r.start, during: r.hostTitle }));
}

/** One line per activity, for the review at the bottom. */
export function summaryLines(st: CatchUpState): { label: string; ms: number; unclassified?: boolean }[] {
  const l = layout(st);
  const out: { label: string; ms: number; unclassified?: boolean }[] = [{ label: st.origin.title || 'Activity', ms: l.originEnd - st.origin.start }];
  let gap = 0;
  for (const r of l.rows) {
    if (r.kind === 'gap') gap += r.end - r.start;
    else if (r.fits) out.push({ label: r.item?.title ?? '', ms: r.end - r.start });
  }
  if (gap >= MIN) out.push({ label: 'Unclassified', ms: gap, unclassified: true });
  return out;
}

/**
 * Put what Recall understood into the sequence. Whatever matches the forgotten activity decides how long it lasted
 * (counted from its real start); the rest become items in order, with a fixed start where they were clearly later.
 */
export function fromWords(st: CatchUpState, items: Proposed[], categories: Category[], entries: Entry[]): { st: CatchUpState; notes: string[] } {
  const notes: string[] = [];
  const sorted = [...items].sort((a, b) => a.start - b.start);
  const norm = (t: string): string => fold(t).replace(/\b(the|a|my|some)\b/g, '').replace(/\s+/g, ' ').trim();
  const ok = norm(st.origin.title);
  const first = sorted[0];
  const k = first ? norm(first.title) : '';
  const matches = !!first && !!ok && !!k && (k === ok || ok.includes(k) || k.includes(ok));
  let next: CatchUpState = { ...st, items: [], secs: st.secs.filter((x) => x.host === 'origin') };
  if (matches) {
    const stated = first.endBasis === 'stated' ? first.end - st.origin.start : first.end - first.start;
    next = setOriginMinutes(next, stated / MIN);
  }
  const rest = matches ? sorted.slice(1) : sorted;
  // Recall spaced these back from the last time you gave; share the time after the forgotten activity out again.
  const originEnd = st.origin.start + next.originMinutes * MIN;
  const lastRest = rest.at(-1);
  let spaced = rest;
  if (lastRest && lastRest.endBasis !== 'suggested' && rest.every((p) => p.startBasis !== 'stated') && lastRest.end > originEnd + FIVE * rest.length) {
    const total = rest.reduce((n, p) => n + Math.max(MIN, p.end - p.start), 0);
    const room = Math.min(lastRest.end, st.limit) - originEnd;
    let acc = originEnd;
    spaced = rest.map((p, i) => {
      const end = i === rest.length - 1 ? Math.min(lastRest.end, st.limit) : minute(acc + (room * Math.max(MIN, p.end - p.start)) / total);
      const out = { ...p, start: acc, end };
      acc = end;
      return out;
    });
  }
  let cursor = originEnd;
  for (const p of spaced) {
    const minutes = Math.round((Math.min(p.end, st.limit) - Math.max(p.start, cursor)) / MIN);
    if (minutes < 3 || p.start >= st.limit) {
      notes.push(`“${p.title}” fell outside the time since the timer started and was left out.`);
      continue;
    }
    const g = guessCategory(p.title, categories, entries);
    next = addItem(next, { title: p.title, categoryId: p.categoryId ?? g.categoryId, ...((p.projectId ?? g.projectId) ? { projectId: (p.projectId ?? g.projectId) as ID } : {}), minutes }, entries, categories);
    const added = next.items[next.items.length - 1];
    // A start that was stated and is clearly later than the end of the one before is kept, so the gap stays a gap.
    if (p.startBasis === 'stated' && p.start - cursor >= 5 * MIN) next = { ...next, items: next.items.map((x) => (x.id === added.id ? { ...x, startAt: p.start, firm: true } : x)) };
    cursor = Math.max(p.start, cursor) + minutes * MIN;
  }
  return { st: next, notes };
}
