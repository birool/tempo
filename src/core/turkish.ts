/**
 * Turkish phrasing for "Recall your day", translated into the plain forms the day reader already understands.
 *
 * Turkish puts the time first and a suffix on it ("11:30'da evden çıktım"), says "yaklaşık" or "civarı" for about, and
 * chains things with "sonra". Rather than teach every rule a second language, the text is rewritten into the
 * English-shaped phrasing ("left home 11:30", "around 17:30", "then") and the activity words are left exactly as
 * written, so titles stay Turkish. Text with none of these words comes back unchanged.
 */

const L = '\\p{L}';
// Word edges that understand Turkish letters (JavaScript's \b does not).
const B = `(?<![${L}\\d])`;
const E = `(?![${L}\\d])`;
const TIME = '(\\d{1,2}(?:[:.]\\d{2})?)';
const SUFFIX = `(?:\\s*['’]\\s*(?:da|de|ta|te)${E})?`;

const NUMBER_WORDS: Record<string, number> = { bir: 1, iki: 2, 'üç': 3, uc: 3, 'dört': 4, dort: 4, 'beş': 5, bes: 5, 'altı': 6, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10 };

const rule = (re: string, to: string | ((...m: string[]) => string)): [RegExp, string | ((...m: string[]) => string)] => [new RegExp(re, 'giu'), to];

export function normalizeTurkish(input: string): string {
  let t = input;
  const apply = (r: [RegExp, string | ((...m: string[]) => string)]): void => {
    t = t.replace(r[0], r[1] as string);
  };

  // Durations, before anything reads "saat" as a clock word.
  apply(rule(`${B}yarım\\s+saat${E}`, 'half an hour'));
  apply(rule(`${B}yarim\\s+saat${E}`, 'half an hour'));
  apply(rule(`${B}çeyrek\\s+saat${E}`, '15 minutes'));
  apply(rule(`${B}bir\\s+buçuk\\s+saat${E}`, '1.5 hours'));
  apply(rule(`${B}(${Object.keys(NUMBER_WORDS).join('|')})\\s+(saat|dakika|dk)${E}`, (_m, w, unit) => `${NUMBER_WORDS[w.toLowerCase()]} ${unit.toLowerCase() === 'saat' ? 'hours' : 'minutes'}`));
  apply(rule(`${B}(\\d+(?:[.,]\\d+)?)\\s*(?:saat|sa)${E}(?!\\s*\\d)`, '$1 hours'));
  apply(rule(`${B}(\\d+)\\s*(?:dakika|dakka|dak|dk)${E}`, '$1 minutes'));
  apply(rule(`(minutes|hours|an hour|half an hour)\\s+(?:kadar|sürdü|surdu|boyunca)${E}`, '$1'));

  // "about": before the time ("yaklaşık 17:30") or after it ("17:30 civarı", "17:30 gibi", "17:30 sularında").
  apply(rule(`${B}(?:yaklaşık|yaklasik)\\s+(?:saat\\s+)?${TIME}${SUFFIX}`, 'around $1'));
  apply(rule(`(?:${B}saat\\s+)?${TIME}${SUFFIX}\\s+(?:civarı|civari|civarında|civarinda|gibi|sularında|sularinda)${E}`, 'around $1'));

  // "until" and "since".
  apply(rule(`(?:${B}saat\\s+)?${TIME}\\s*(?:['’]\\s*(?:a|e|ya|ye))?\\s+kadar${E}`, 'until $1'));
  apply(rule(`${TIME}\\s*['’]\\s*(?:dan|den|tan|ten)\\s+beri${E}`, 'since $1'));

  // "at": "saat 17:30", "17:30'da", "5'te".
  apply(rule(`${B}saat\\s+${TIME}(?:\\s*['’]\\s*(?:da|de|ta|te)${E})?`, 'at $1'));
  apply(rule(`${B}${TIME}\\s*['’]\\s*(?:da|de|ta|te)${E}`, 'at $1'));

  // Leaving and arriving. The time comes first in Turkish ("at 11:30 evden çıktım"), the reader wants it after.
  const leave = `(?:evden\\s+|işten\\s+|isten\\s+|okuldan\\s+)?(?:yola\\s+)?(?:çıktım|ciktim|çıktık|ciktik)${E}`;
  apply(rule(`${B}(?:(?:at|around)\\s+)?${TIME}\\s+${leave}`, (m, time) => `left home ${/around/i.test(m) ? 'around ' : 'at '}${time}`));
  apply(rule(`${B}${leave}`, 'left home'));
  const arrive = `(?:(?:eve|oraya|buraya|işe|ise|okula)\\s+)?(?:geldim|geldik|vardım|vardim|vardık|vardik|döndüm|dondum|döndük|dondum|ulaştım|ulastim|ulaştık|ulastik|bitirdim|bitirdik)${E}`;
  apply(rule(`${B}(?:(?:at|around)\\s+)?${TIME}\\s+(?:[${L}]+\\s+)?${arrive}`, (m, time) => `arrived ${/around/i.test(m) ? 'around ' : 'at '}${time}`));
  apply(rule(`${B}${arrive}`, 'arrived'));

  // Chaining.
  apply(rule(`${B}(?:daha\\s+sonra|ve\\s+sonra|sonrasında|sonrasinda|ardından|ardindan|akabinde|derken|sonra)${E}`, ' then '));
  return t;
}

/** Words that carry no activity in Turkish, so a clause made only of them is not an activity. */
export const TURKISH_FILLER = ['ve', 'ben', 'biz', 'ama', 'yani', 'iste', 'sonra', 'ki', 'de', 'da', 'bir', 'sonrasinda'];

/** "Hastaneye gittim" is "Hastaneye": the closing first-person verb is dropped, never the activity itself. */
export function trimTurkishVerb(title: string): string {
  const parts = title.trim().split(/\s+/);
  if (parts.length < 2) return title;
  const last = parts[parts.length - 1];
  const f = last.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ü/g, 'u');
  if (last.length >= 6 && /(?:dim|dum|tim|tum|dik|duk|tik|tuk)$/.test(f)) return parts.slice(0, -1).join(' ');
  return title;
}
