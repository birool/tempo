import type { Category, ID } from './types';
import { DAY, HOUR, MIN, addDays, startOfDay } from './time';

/**
 * Natural capture: "reading Atomic Habits 45m ago #book", "meeting 9:30-10:15",
 * "run 30m", "deep work since 9". Pure and offline. Phase 5 can put an AI model
 * behind the same ParsedCapture shape; the UI always shows it for review first.
 */
export interface ParsedCapture {
  title: string;
  categoryId: ID | null;
  tags: string[];
  /** 'start' begins (or backdates) a running timer; 'log' records a finished entry. */
  kind: 'start' | 'log';
  start: number;
  end: number | null;
  /** Plain-language notes on what was understood, shown in the preview. */
  understood: string[];
}

const UNIT_MS: Record<string, number> = {
  h: HOUR, hr: HOUR, hrs: HOUR, hour: HOUR, hours: HOUR,
  m: MIN, min: MIN, mins: MIN, minute: MIN, minutes: MIN,
};

const DURATION_RE = /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b(?:\s*(\d+)\s*(minutes?|mins?|m)\b)?/i;
const RANGE_RE = /(?:\bfrom\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|\bto\b|\buntil\b)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;
const SINCE_RE = /\b(?:since|at|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;

function clock(h: string, m: string | undefined, ap: string | undefined): { h: number; m: number } | null {
  let hh = Number(h);
  const mm = m ? Number(m) : 0;
  if (ap) {
    const pm = ap.toLowerCase() === 'pm';
    if (hh < 1 || hh > 12) return null;
    hh = (hh % 12) + (pm ? 12 : 0);
  }
  if (hh > 23 || mm > 59) return null;
  return { h: hh, m: mm };
}

const at = (dayStart: number, c: { h: number; m: number }): number => {
  const d = new Date(dayStart);
  d.setHours(c.h, c.m, 0, 0);
  return d.getTime();
};

export function matchCategory(word: string, categories: Category[]): Category | null {
  const w = word.trim().toLowerCase().replace(/[^\p{L}\p{N}-]/gu, '');
  if (!w) return null;
  const live = categories.filter((c) => !c.deleted);
  const exact = live.find((c) => c.name.toLowerCase() === w || c.aliases.some((a) => a.toLowerCase() === w));
  if (exact) return exact;
  if (w.length >= 3) return live.find((c) => c.name.toLowerCase().startsWith(w)) ?? null;
  return null;
}

export function parseCapture(input: string, categories: Category[], now: number): ParsedCapture {
  let rest = ` ${input.trim()} `;
  const understood: string[] = [];

  // tags
  const tags: string[] = [];
  rest = rest.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_m, sp: string, t: string) => {
    tags.push(t.toLowerCase());
    return sp;
  });
  if (tags.length) understood.push(`tags ${tags.map((t) => `#${t}`).join(' ')}`);

  // explicit category: @name
  let category: Category | null = null;
  rest = rest.replace(/(^|\s)@([\p{L}\p{N}-]+)/gu, (m, sp: string, name: string) => {
    const c = matchCategory(name, categories);
    if (c && !category) {
      category = c;
      return sp;
    }
    return m;
  });

  // day modifiers
  let dayStart = startOfDay(now);
  if (/\byesterday\b/i.test(rest)) {
    dayStart = addDays(now, -1);
    rest = rest.replace(/\byesterday\b/gi, ' ');
    understood.push('yesterday');
  }

  let start = now;
  let end: number | null = null;
  let kind: 'start' | 'log' = 'start';

  const range = RANGE_RE.exec(rest);
  const since = SINCE_RE.exec(rest);
  const dur = DURATION_RE.exec(rest);

  if (range) {
    const a = clock(range[1], range[2], range[3] ?? range[6]);
    const b = clock(range[4], range[5], range[6] ?? range[3]);
    if (a && b) {
      let s = at(dayStart, a);
      let e = at(dayStart, b);
      if (e <= s) e += DAY;
      if (e > now && dayStart === startOfDay(now)) {
        s -= DAY;
        e -= DAY;
      }
      start = s;
      end = e;
      kind = 'log';
      rest = rest.replace(range[0], ' ');
      understood.push('time range');
    }
  }

  if (kind === 'start' && since) {
    const c = clock(since[1], since[2], since[3]);
    if (c) {
      let s = at(dayStart, c);
      if (s > now) s -= DAY;
      start = s;
      kind = 'start';
      rest = rest.replace(since[0], ' ');
      understood.push('started earlier');
    }
  }

  if (kind === 'start' && start === now && dur) {
    const h = dur[2].toLowerCase();
    const ms = Number(dur[1].replace(',', '.')) * UNIT_MS[h.startsWith('h') ? 'h' : 'm'] + (dur[3] ? Number(dur[3]) * MIN : 0);
    if (ms > 0 && ms <= 24 * HOUR) {
      const after = rest.slice(dur.index + dur[0].length);
      const ago = /^\s*ago\b/i.test(after);
      rest = rest.replace(dur[0], ' ').replace(/\bago\b/i, ' ');
      if (ago) {
        start = now - ms;
        understood.push('started that long ago, still running');
      } else {
        end = now;
        start = now - ms;
        kind = 'log';
        understood.push('finished just now');
      }
      rest = rest.replace(/\b(for|spent|about|around)\b/gi, ' ');
    }
  }

  // leading category word(s)
  const words = rest.trim().split(/\s+/).filter(Boolean);
  let leadIndex = -1;
  if (!category && words.length) {
    const skip = /^(i|spent|was|am|im|i'm|doing|did|for|on|a|the)$/i;
    let seen = 0;
    for (let i = 0; i < words.length && seen < 2; i++) {
      if (skip.test(words[i])) continue;
      seen++;
      const c = matchCategory(words[i], categories);
      if (c) {
        category = c;
        leadIndex = i;
        break;
      }
    }
  }

  const kept = words.filter((_w, i) => i !== leadIndex);
  const title = kept
    .join(' ')
    .replace(/^(i\s+)?(spent|was|am|i'm|im)\s+/i, '')
    .replace(/^(for|on|about)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cat = category as Category | null;
  if (cat) understood.unshift(`category ${cat.name}`);
  return { title, categoryId: cat ? cat.id : null, tags, kind, start, end, understood };
}
