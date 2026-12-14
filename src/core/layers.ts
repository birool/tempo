import { t } from '../i18n';
import { DAY, HOUR, MIN } from './time';
import type { Entry, ID, Secondary } from './types';

/**
 * Contexts and secondary activities, kept inside the existing entries so nothing new has to sync.
 * A context is a label on primary entries (never time of its own). A secondary activity is an interval inside one
 * primary entry (never added to its time). Totals and stats read entries only, so neither can inflate them.
 */

const live = (e: Entry): boolean => !e.deleted && !e.inbox;

/** A secondary interval clipped to its entry; an open one on a stopped entry ends with the entry. */
export function secondaryRange(e: Entry, s: Secondary, now: number): { start: number; end: number } {
  const lo = e.start;
  const hi = e.end ?? now;
  const end = Math.min(s.end ?? hi, hi);
  return { start: Math.max(s.start, lo), end: Math.max(end, Math.max(s.start, lo)) };
}

export function secondaryList(e: Entry): Secondary[] {
  return e.secondary ?? [];
}

/** The interval still running on a running entry. */
export function openSecondary(e: Entry): Secondary | undefined {
  return e.end === null ? secondaryList(e).find((s) => s.end === null) : undefined;
}

/** Minutes of secondary activity inside this entry (overlaps among them counted once). Display only. */
export function secondaryMs(e: Entry, now: number): number {
  const r = secondaryList(e).map((s) => secondaryRange(e, s, now)).filter((x) => x.end > x.start).sort((a, b) => a.start - b.start);
  let total = 0;
  let cur = -Infinity;
  for (const x of r) {
    const from = Math.max(x.start, cur);
    if (x.end > from) total += x.end - from;
    cur = Math.max(cur, x.end);
  }
  return total;
}

/** Why a set of secondary intervals is not allowed, or null when fine: inside the entry, positive length, never two at once. */
export function secondaryProblem(e: Entry, list: Secondary[], now: number): string | null {
  const hi = e.end ?? now;
  const r = list.map((s) => ({ s, start: s.start, end: s.end ?? hi })).sort((a, b) => a.start - b.start);
  for (let i = 0; i < r.length; i++) {
    if (r[i].end <= r[i].start) return t('A secondary activity needs a length.');
    if (r[i].start < e.start || r[i].end > hi) return t('A secondary activity has to stay inside its main activity.');
    if (i > 0 && r[i].start < r[i - 1].end) return t('Only one secondary activity can run at a time.');
  }
  return null;
}

/* ---------- context ---------- */

/** Entries of a context that touch or sit within this long of each other are one session. */
const SESSION_GAP = 20 * MIN;

export interface ContextSession {
  ctx: string;
  start: number;
  end: number | null;
  entryIds: ID[];
  /** Primary time inside it. The context itself adds nothing. */
  primaryMs: number;
}

export function contextSessions(entries: Entry[], now: number): ContextSession[] {
  const sorted = entries.filter((e) => live(e) && e.ctx).sort((a, b) => a.start - b.start);
  const out: ContextSession[] = [];
  for (const e of sorted) {
    const last = out[out.length - 1];
    const end = e.end ?? null;
    if (last && last.ctx === e.ctx && last.end !== null && e.start - last.end <= SESSION_GAP) {
      last.entryIds.push(e.id);
      last.end = end;
      last.primaryMs += (e.end ?? now) - e.start;
    } else out.push({ ctx: e.ctx as string, start: e.start, end, entryIds: [e.id], primaryMs: (e.end ?? now) - e.start });
  }
  return out;
}

/** The context a new activity inherits: the running one's, else that of what just ended. */
export function activeContext(entries: Entry[], now: number): string | undefined {
  const run = entries.find((e) => live(e) && e.end === null);
  if (run) return run.ctx;
  let best: Entry | undefined;
  for (const e of entries) if (live(e) && e.end !== null && e.end <= now && (!best || (e.end as number) > (best.end as number))) best = e;
  return best && now - (best.end as number) <= 15 * MIN ? best.ctx : undefined;
}

export interface ContextChoice { ctx: string; uses: number; why: string }

const sameKind = (a: number, b: number): boolean => ((new Date(a).getDay() + 6) % 7 >= 5) === ((new Date(b).getDay() + 6) % 7 >= 5);
const hourOf = (t: number): number => new Date(t).getHours() + new Date(t).getMinutes() / 60;

/**
 * Contexts you could pick now, from your own history only (no location is read): ones used at about this hour on
 * the same kind of day first, then your most used. `suggested` is set only when the pattern is clear.
 */
export function contextChoices(entries: Entry[], now: number): { choices: ContextChoice[]; suggested?: ContextChoice } {
  const used = new Map<string, { uses: number; near: number }>();
  for (const e of entries) {
    if (!live(e) || !e.ctx || now - e.start > 60 * DAY) continue;
    const u = used.get(e.ctx) ?? { uses: 0, near: 0 };
    u.uses++;
    if (sameKind(e.start, now) && Math.abs(hourOf(e.start) - hourOf(now)) <= 2) u.near++;
    used.set(e.ctx, u);
  }
  const all = [...used].map(([ctx, u]) => ({ ctx, uses: u.uses, near: u.near, why: u.near >= 3 ? 'about this time' : `${u.uses} ${u.uses === 1 ? 'time' : 'times'}` }));
  all.sort((a, b) => b.near - a.near || b.uses - a.uses || a.ctx.localeCompare(b.ctx));
  const top = all[0];
  const second = all[1];
  const suggested = top && top.near >= 3 && (!second || top.near >= second.near * 2) ? top : undefined;
  return { choices: all.map(({ ctx, uses, why }) => ({ ctx, uses, why })), suggested: suggested && { ctx: suggested.ctx, uses: suggested.uses, why: suggested.why } };
}

/** Clean a typed context name. */
export const cleanCtx = (s: string): string => s.trim().replace(/\s+/g, ' ').slice(0, 40);

export const HOURS = HOUR;
