/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TR, getLang, setLang, t } from '../src/i18n';

const unescape = (k: string): string => k.replace(/\\(['\\n])/g, (_m, c: string) => (c === 'n' ? '\n' : c));

/** Every t('English text'), tn(n, '…', '…'), tj('…') and T('…') written directly in the code. */
function literals(): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'i18n') walk(p); continue; }
      if (!/\.tsx?$/.test(name) || / copy\./.test(name)) continue;
      const src = readFileSync(p, 'utf8');
      const re = /\b(?:t|tj|T)\(\s*'((?:[^'\\\n]|\\.)*)'|\btn\(\s*[^,()]+,\s*'((?:[^'\\\n]|\\.)*)'\s*,\s*'((?:[^'\\\n]|\\.)*)'/g;
      for (const m of src.matchAll(re)) for (const k of [m[1], m[2], m[3]]) if (k !== undefined) found.set(unescape(k), p);
    }
  };
  walk('src');
  return found;
}
const holes = (s: string): string[] => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

describe('Turkish translations', () => {
  const all = literals();
  it('finds the texts in the code', () => expect(all.size).toBeGreaterThan(500));
  it('has a Turkish entry for every text', () => {
    const missing = [...all].filter(([k]) => !(k in TR) && /[A-Za-z]{2}/.test(k)).map(([k, f]) => `${f}: ${k}`);
    expect(missing).toEqual([]);
  });
  it('keeps the same {placeholders}', () => {
    const bad = [...all].filter(([k]) => k in TR && holes(TR[k]).join() !== holes(k).join()).map(([k]) => k);
    expect(bad).toEqual([]);
  });
  it('switches language', () => {
    const before = getLang();
    setLang('tr'); expect(t('Today')).toBe(TR['Today'] ?? 'Today');
    setLang('en'); expect(t('Today')).toBe('Today');
    setLang(before);
  });
});
