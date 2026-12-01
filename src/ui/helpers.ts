import type { Category, Entry } from '../core/types';
import { store } from '../app';

/** CSS colour for a category (or the neutral one for "no category"). */
export const catColor = (c: Category | undefined | null): string => (c ? `var(--k${c.color})` : 'var(--k-none)');

export const categoryOf = (e: Pick<Entry, 'categoryId'>): Category | undefined => store.category(e.categoryId);

export const entryName = (e: Pick<Entry, 'title' | 'categoryId'>): string =>
  e.title.trim() || store.category(e.categoryId)?.name || 'Untitled';

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** True when the user is typing in a field, so single-key shortcuts must stay out of the way. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}
