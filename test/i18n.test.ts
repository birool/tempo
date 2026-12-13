import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { fmtDuration } from '../src/core/time';
import { lang, setLang, t, tx } from '../src/i18n';

describe('i18n', () => {
  it('every English key has a Turkish text with the same {placeholders}', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(tr[k], k).toBeTruthy();
      expect(ph(tr[k]), k).toBe(ph(en[k]));
    }
  });
  it('switches language and fills parameters', () => {
    setLang('tr');
    expect(lang()).toBe('tr');
    expect(t('cu.endAt', { time: '14:30' })).toBe('14:30 saatinde bitir');
    expect(fmtDuration(90 * 60_000)).toBe('1 sa 30 dk');
    expect(tx('cu.ended', { time: 'x' }).join('')).toBe('bitiş x');
    setLang('en');
    expect(fmtDuration(90 * 60_000)).toBe('1h 30m');
  });
});
