import type { ComponentChildren } from 'preact';
import { trActions } from './tr/actions';
import { trCore } from './tr/core';
import { trCoreA } from './tr/core-a';
import { trCoreB } from './tr/core-b';
import { trUiA } from './tr/ui-a';
import { trUiB } from './tr/ui-b';
import { trUiC } from './tr/ui-c';
import { trUiD } from './tr/ui-d';
import { trReports } from './tr/reports';

/**
 * Tempo's own small translation layer (English and Turkish).
 *  - English text IS the key: t('Stop & save'). Anything without a Turkish entry simply shows in English.
 *  - Values go in as {name}: t('Started {time}', { time }).
 *  - Plurals: tn(n, '{n} entry', '{n} entries'). Turkish uses one form after a number, so both map to the same text.
 *  - Text with markup inside: tj('{name} has been running', { name: <strong>{x}</strong> }).
 *  - T('text') only marks a string for the dictionary (for labels kept in tables and looked up later with t()).
 * test/i18n.test.ts checks that every literal has a Turkish entry and the same {placeholders}.
 */

export type Lang = 'en' | 'tr';
export const LANGS: readonly Lang[] = ['en', 'tr'];
const KEY = 'tempo2.lang';

export const TR: Record<string, string> = { ...trCore, ...trCoreA, ...trCoreB, ...trUiA, ...trUiB, ...trUiC, ...trUiD, ...trReports, ...trActions };

function detect(): Lang {
  try {
    const s = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (s === 'en' || s === 'tr') return s;
  } catch {
    /* storage blocked (private or sandboxed frame): use the default */
  }
  return 'tr'; // Turkish is the app's default until a language has been chosen
}

let current: Lang = detect();
const listeners = new Set<() => void>();

export const getLang = (): Lang => current;

/** The Intl locale for dates and numbers: Turkish for Turkish; for English the browser's own English, else British (24 h clock). */
export function locale(): string {
  if (current === 'tr') return 'tr-TR';
  return typeof navigator !== 'undefined' && /^en/i.test(navigator.language || '') ? navigator.language : 'en-GB';
}

export function setLang(l: Lang): void {
  if (l === current) return;
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* ignore */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
  listeners.forEach((f) => f());
}

export function onLang(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

const fill = (s: string, vars?: Record<string, string | number | null | undefined>): string => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m)) : s);

export function t(key: string, vars?: Record<string, string | number | null | undefined>): string {
  return fill(current === 'tr' ? TR[key] ?? key : key, vars);
}

/** A string that is only marked for the dictionary; translate it later with t(). */
export const T = (key: string): string => key;

/** Plural: `one` when n is 1, else `other`. {n} is filled in automatically. */
export function tn(n: number, one: string, other: string, vars?: Record<string, string | number | null | undefined>): string {
  return t(n === 1 ? one : other, { n, ...vars });
}

/** Translated text with JSX (or other nodes) in the placeholders. */
export function tj(key: string, vars: Record<string, ComponentChildren>): ComponentChildren {
  const s = current === 'tr' ? TR[key] ?? key : key;
  return s.split(/(\{\w+\})/g).map((part) => {
    const m = /^\{(\w+)\}$/.exec(part);
    return m && m[1] in vars ? vars[m[1]] : part;
  });
}

if (typeof document !== 'undefined') document.documentElement.lang = current;
