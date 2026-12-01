import type { Category, ChecklistItem, Entry, FieldData, FieldDef, FieldType, FieldValue } from './types';

/** Pure helpers for category-specific fields. The UI never special-cases a category: it only reads these. */

export const isEmptyValue = (v: FieldValue | undefined): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && (v.length === 0 || v.every((x) => x === null)));

/** Short, human text for a field value (used in chips and list rows). */
export function formatValue(f: FieldDef, v: FieldValue | undefined): string {
  if (isEmptyValue(v)) return '';
  switch (f.type) {
    case 'range': {
      const [a, b] = v as [number | null, number | null];
      const u = f.unit ? `${f.unit} ` : '';
      if (a != null && b != null) return `${u}${a}–${b}`;
      if (a != null) return `${u}${a}→`;
      return `${u}→${b}`;
    }
    case 'number':
      return f.unit === '%' ? `${v}%` : `${v}${f.unit ? ` ${f.unit}` : ''}`;
    case 'people':
    case 'multi':
      return (v as string[]).join(', ');
    case 'checklist': {
      const items = v as ChecklistItem[];
      return `${items.filter((i) => i.done).length}/${items.length} done`;
    }
    case 'rating':
      return `${v}/5`;
    case 'date': {
      const d = new Date(`${v}T00:00:00`);
      return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    }
    default:
      return String(v);
  }
}

/** Drop empty values so stored entries stay small. */
export function cleanData(data: FieldData): FieldData {
  const out: FieldData = {};
  for (const [k, v] of Object.entries(data)) if (!isEmptyValue(v)) out[k] = v;
  return out;
}

/** The one-line summary of an entry's details (skips long text), e.g. ["Atomic Habits", "p. 120–138"]. */
export function entryDetails(e: Pick<Entry, 'data'>, category: Category | undefined, max = 3): string[] {
  if (!category) return [];
  const out: string[] = [];
  for (const f of category.fields) {
    if (f.type === 'longtext' || f.type === 'checklist') continue;
    const text = formatValue(f, e.data[f.key]);
    if (text) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** Fields worth carrying into the next session of the same activity. */
export const isCarried = (f: FieldDef): boolean => !!f.remember || (!!f.quick && (f.type === 'select' || f.type === 'dropdown' || f.type === 'people'));

/**
 * Data to start a new session with, from a previous one: only fields that make sense to repeat,
 * and page ranges continue where the last session ended.
 */
export function carryForward(category: Category | undefined, data: FieldData): FieldData {
  if (!category) return {};
  const out: FieldData = {};
  for (const f of category.fields) {
    const v = data[f.key];
    if (!isCarried(f) || isEmptyValue(v)) continue;
    if (f.type === 'range') {
      const [a, b] = v as [number | null, number | null];
      out[f.key] = [b ?? a, null];
    } else out[f.key] = v;
  }
  return out;
}

const THREAD_TYPES: FieldType[] = ['text', 'select', 'dropdown', 'people'];

/**
 * Starting the next session of the same titled work: everything that says what the work is
 * (project, type, priority, deliverable, who) comes along; how a session went (outcome, notes,
 * checklists, ratings, numbers) does not. A page range still continues where it ended.
 */
export function carryForThread(category: Category | undefined, data: FieldData): FieldData {
  const out = carryForward(category, data);
  if (!category) return out;
  for (const f of category.fields) {
    if (f.key in out || !THREAD_TYPES.includes(f.type) || isEmptyValue(data[f.key])) continue;
    out[f.key] = data[f.key];
  }
  return out;
}
