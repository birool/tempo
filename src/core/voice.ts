import { t } from '../i18n';
import type { Category, Entry, ID } from './types';
import { fold } from './activities';
import { guessCategory } from './reconstruct';
import { isPaused } from './time';

/**
 * What a spoken sentence means, in English and Turkish. Pure and offline: the browser turns speech into text, and this
 * turns the text into one clear action ("start Reading", "stop", "pause", "switch to Namaz") or says it did not
 * understand. Anything about the past or with clock times is handed to "Recall your day", which shows a review first.
 */

export type VoiceIntent =
  | { kind: 'start'; title: string; categoryId: ID | null; agoMin?: number }
  | { kind: 'stop'; agoMin?: number }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'recall'; text: string }
  | { kind: 'none'; reason: string };

export interface VoiceContext {
  running: Entry | undefined;
  categories: Category[];
  entries: Entry[];
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40,
  bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, onbes: 15, yirmi: 20, otuz: 30, kirk: 40,
};

const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);

/** Minutes from "10 minutes ago", "half an hour ago", "bir saat once", else null. Also returns the text without that phrase. */
function readAgo(folded: string): { minutes: number; rest: string } | null {
  const num = '(\\d+(?:[.,]\\d+)?|' + Object.keys(NUMBER_WORDS).join('|') + ')';
  const unit = '(minutes?|mins?|min|dakika|dk|hours?|hrs?|saat)';
  const patterns: [RegExp, (m: RegExpExecArray) => number][] = [
    [/\b(?:half an hour|yarim saat)\s+(?:ago|once)\b/, () => 30],
    [/\b(?:an hour|a hour|bir saat)\s+(?:ago|once)\b/, () => 60],
    [new RegExp(`\\b${num}\\s*${unit}\\s+(?:ago|once)\\b`), (m) => {
      const n = NUMBER_WORDS[m[1]] ?? Number(m[1].replace(',', '.'));
      return /^(h|saat)/.test(m[2]) ? n * 60 : n;
    }],
  ];
  for (const [re, f] of patterns) {
    const m = re.exec(folded);
    if (m) {
      const minutes = Math.round(f(m));
      if (minutes >= 1 && minutes <= 12 * 60) return { minutes, rest: (folded.slice(0, m.index) + ' ' + folded.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}

const STOP = new Set(['stop', 'done', 'finished', 'finish', 'end', 'bitti', 'bitirdim', 'bitirdik', 'durdur', 'dur', 'sonlandir', 'yeter', 'complete', 'completed', 'stopped', 'ended']);
const STOP_PHRASES = [/^(?:i m |im |i am |we re |that s )?(?:done|finished|all done|it)(?: now| here)?$/, /^that s (?:it|all)$/, /^tamam bitti$/, /^bu kadar$/, /^(?:i )?(?:m )?stopped$/];
const PAUSE = [/^(?:please )?(?:pause|hold on|hold|take a break|taking a break|i m taking a break|im taking a break|i need a break|break|short break|coffee break)(?: now| please)?$/, /^(?:ara|ara ver|ara veriyorum|mola|mola veriyorum|mola ver|duraklat|bir dakika)$/];
const RESUME = [/^(?:please )?(?:resume|continue|carry on|keep going|back to it|i m back|im back|back)(?: now| please)?$/, /^(?:devam|devam et|devam ediyorum|geri dondum|dondum)$/];

const LEAD = [
  /^(?:ok(?:ay)? |hey |so |please |and )+/,
  /^(?:i m |im |i am |we re |we are )?(?:going to |gonna |about to |starting to |beginning to )?(?:start|starting|begin|beginning|switch(?:ing)? to|move(?:d)? on to|moving on to|go(?:ing)? to|time for|work(?:ing)? on|now|next|let s start|lets start|let s)(?= )/,
  /^(?:i m |im |i am |we re |we are |i ll |i will |now i m |now im |now i am |now )/,
  /^(?:simdi |su an |sirada |bundan sonra )/,
];
const HELPER = /^(?:having|eating|doing|taking|making|drinking|getting|going for|going to|going on)\s+/;
const ARTICLE = /^(?:a|an|the|my|some)\s+/;

/** Turkish "I am doing X": drop the closing verb of first person present ("kahvaltı yapıyorum" is "Kahvaltı"). */
function trimTurkishTail(tokens: string[]): string[] {
  if (tokens.length < 2) return tokens;
  const last = fold(tokens[tokens.length - 1]);
  if (/(?:yorum|yoruz|iyorum|uyorum)$/.test(last) && last.length >= 6) return tokens.slice(0, -1);
  return tokens;
}

const cap = (s: string): string => s.trim().replace(/\s+/g, ' ').slice(0, 80).replace(/^./u, (c) => c.toLocaleUpperCase('tr'));

function hasClockOrDuration(f: string): boolean {
  if (/\b\d{1,2}[:.]\d{2}\b/.test(f)) return true;
  if (/\b\d{1,2}\s*(?:am|pm|a m|p m)\b/.test(f)) return true;
  if (/\b(?:at|from|until|till|between|saat)\s+\d{1,2}\b/.test(f)) return true;
  if (/\bfor\s+(?:\d+|an?|half an?|one|two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:minutes?|mins?|hours?|hrs?|hour)\b/.test(f)) return true;
  if (/\b(?:\d+|bir|iki|uc|dort|bes|yarim)\s*(?:dakika|dk|saat)\b/.test(f)) return true;
  return false;
}

const PAST = /^(?:i |we )?(?:was|were|had|went|did|ate|slept|worked|walked|read|watched|finished|studied|spent|took|cooked|met|visited|called)\b/;
const TR_PAST = /(?:dim|dum|tim|tum|dik|duk|tik|tuk)$/;

export function interpret(transcript: string, ctx: VoiceContext): VoiceIntent {
  const original = transcript.trim().replace(/[.!?]+$/g, '');
  if (!original) return { kind: 'none', reason: t('I didn’t catch anything.') };
  let f = fold(original);
  const ago = readAgo(f);
  if (ago) f = ago.rest;
  const running = ctx.running;
  const paused = !!running && isPaused(running);

  // Whole-sentence commands first.
  const toks = words(f);
  const isStop = STOP_PHRASES.some((re) => re.test(f)) || (toks.length <= 3 && STOP.has(toks[0]) && !(toks.length > 1 && /^(?:smoking|using)$/.test(toks[1])));
  if (isStop) {
    if (!running) return { kind: 'none', reason: t('Nothing is running to stop.') };
    return { kind: 'stop', ...(ago ? { agoMin: ago.minutes } : {}) };
  }
  if (PAUSE.some((re) => re.test(f))) {
    if (!running) return { kind: 'none', reason: t('Nothing is running to pause.') };
    if (paused) return { kind: 'none', reason: t('It is already paused.') };
    return { kind: 'pause' };
  }
  if (RESUME.some((re) => re.test(f))) {
    if (!running) return { kind: 'none', reason: t('Nothing is running to resume.') };
    if (!paused) return { kind: 'none', reason: t('It isn’t paused.') };
    return { kind: 'resume' };
  }

  // Anything about the past or with clock times is reviewed in Recall, never saved from a sentence.
  if (!ago && (hasClockOrDuration(f) || PAST.test(f) || (toks.length >= 2 && TR_PAST.test(toks[toks.length - 1])))) return { kind: 'recall', text: original };

  // Otherwise: "what I am doing". Strip the lead-in and helper words from the original wording, keeping Turkish letters.
  // Apostrophes fold to spaces ("I'm" -> "i m"), so the lead-in is stripped from the folded text and mapped back below.
  let rest = f;
  const drop = (re: RegExp): boolean => {
    const m = re.exec(rest);
    if (!m || !m[0].trim()) return false;
    rest = rest.slice(m[0].length).trimStart();
    return true;
  };
  let changed = true;
  let guard = 0;
  let helperDropped = false;
  while (changed && guard++ < 6) {
    changed = false;
    for (const re of LEAD) changed = drop(re) || changed;
  }
  if (drop(HELPER)) helperDropped = true;
  if (helperDropped) drop(ARTICLE);
  rest = rest.replace(/\s+(?:now|please|timer|the timer|simdi|lutfen)$/g, '').trim();

  // Turkish endings: "<x> baslat/basla/basliyorum", "<x>'e geciyorum".
  rest = rest.replace(/\s+(?:basla|baslat|basliyorum|basliyoruz|baslayalim|basladim)$/g, '').replace(/\s+(?:geciyorum|geciyoruz|gectim)$/g, '').trim();
  if (!rest || /^(?:start|starting|begin|beginning|switch|switching|next|now|go|going|baslat|basla)$/.test(rest)) return { kind: 'none', reason: t('What are you starting? Try “start reading”.') };

  // Map the cleaned folded words back onto the original wording so Turkish letters survive.
  const origWords = words(original.replace(/[,;]+/g, ' ').replace(/['’]/g, ' '));
  const wanted = words(rest);
  let title = '';
  // Find where the wanted words begin in the original by matching the folded sequence.
  const foldedOrig = origWords.map((w) => fold(w));
  for (let i = 0; i + wanted.length <= foldedOrig.length; i++) {
    if (wanted.every((w, k) => foldedOrig[i + k] === w)) { title = origWords.slice(i, i + wanted.length).join(' '); break; }
  }
  if (!title) title = rest;
  let tokens = trimTurkishTail(words(title));
  // "çalışmaya" -> "çalışma": the dative ending of an infinitive is not part of the activity.
  if (tokens.length) tokens = [...tokens.slice(0, -1), tokens[tokens.length - 1].replace(/(ma|me)(ya|ye)$/i, '$1')];
  title = cap(tokens.join(' '));
  if (!title || title.length < 2) return { kind: 'none', reason: t('I couldn’t tell what to start.') };
  const g = guessCategory(title, ctx.categories, ctx.entries);
  return { kind: 'start', title, categoryId: g.categoryId, ...(ago ? { agoMin: ago.minutes } : {}) };
}

/** A short sentence describing what will happen, for the confirmation card. */
export function describeIntent(intent: VoiceIntent, ctx: VoiceContext): { headline: string; detail?: string } {
  const cat = (id: ID | null): string | undefined => (id ? ctx.categories.find((c) => c.id === id)?.name : undefined);
  const run = ctx.running;
  switch (intent.kind) {
    case 'start': {
      const c = cat(intent.categoryId);
      const ago = intent.agoMin;
      const from = run ? run.title || t('Untitled') : '';
      const headline = run
        ? (ago ? t('Switch from “{from}” to “{title}”, started {n} min ago', { from, title: intent.title, n: ago }) : t('Switch from “{from}” to “{title}”', { from, title: intent.title }))
        : (ago ? t('Start “{title}”, started {n} min ago', { title: intent.title, n: ago }) : t('Start “{title}”'  , { title: intent.title }));
      return { headline, detail: c ? c : t('No category') };
    }
    case 'stop': { const title = run?.title || t('the timer'); return { headline: intent.agoMin ? t('Stop “{title}”, {n} min ago', { title, n: intent.agoMin }) : t('Stop “{title}”', { title }) }; }
    case 'pause': return { headline: t('Pause “{v}”', { v: run?.title || t('the timer') }) };
    case 'resume': return { headline: t('Resume “{v}”', { v: run?.title || t('the timer') }) };
    case 'recall': return { headline: t('Review this in Recall your day'), detail: t('It mentions times or the past, so you’ll see what it understood before anything is saved.') };
    default: return { headline: intent.reason };
  }
}
