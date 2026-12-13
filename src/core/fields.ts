import { locale } from '../i18n';
import type { ChecklistItem, Entry, FieldData, FieldDef, FieldType, FieldValue, Task, TaskFields } from './types';

/** Anything that has fields: a category, or a category merged with a task (see `resolveFields`). */
export type FieldHolder = { fields: FieldDef[] };

/** Pure helpers for category-specific fields. The UI never special-cases a category: it only reads these. */

export const isEmptyValue = (v: FieldValue | undefined): boolean =>
  v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && (v.length === 0 || v.every((x) => x === null)));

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
    case 'checkbox':
      return f.label;
    case 'duration': {
      const mins = Number(v);
      return mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}` : `${mins}m`;
    }
    case 'date': {
      const d = new Date(`${v}T00:00:00`);
      return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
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
export function entryDetails(e: Pick<Entry, 'data'>, category: FieldHolder | undefined, max = 3): string[] {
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
export function carryForward(category: FieldHolder | undefined, data: FieldData): FieldData {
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
export function carryForThread(category: FieldHolder | undefined, data: FieldData): FieldData {
  const out = carryForward(category, data);
  if (!category) return out;
  for (const f of category.fields) {
    if (f.key in out || !THREAD_TYPES.includes(f.type) || isEmptyValue(data[f.key])) continue;
    out[f.key] = data[f.key];
  }
  return out;
}

/* ---------- fields at three levels ---------- */

/**
 * The fields to show for one piece of work: the category's fields as defaults, then the task's changes on top
 * (some hidden, some added, some required, in the task's order). With no task, or a task that changes nothing,
 * this is exactly the category's own list.
 *
 * Values live on the entry, by field key, whatever this returns. Hiding or removing a field here only stops it
 * being asked for; it never touches what was already entered.
 */
export function resolveFields(category: FieldHolder | undefined, task: Pick<Task, 'fields'> | undefined | null): FieldDef[] {
  const base = category?.fields ?? [];
  const tf = task?.fields;
  if (!tf) return base;
  const hide = new Set(tf.hide ?? []);
  const required = new Set(tf.required ?? []);
  const taken = new Set(base.map((f) => f.key));
  const merged = [...base.filter((f) => !hide.has(f.key)), ...(tf.add ?? []).filter((f) => !taken.has(f.key))];
  const pos = new Map((tf.order ?? []).map((k, i) => [k, i]));
  const ordered = merged.map((f, i) => ({ f, i })).sort((a, b) => (pos.get(a.f.key) ?? 1000 + a.i) - (pos.get(b.f.key) ?? 1000 + b.i));
  return ordered.map(({ f }) => (required.has(f.key) && !f.required ? { ...f, required: true } : f));
}

/** The field list for an entry: its category's fields as changed by the task it was logged against. */
export const fieldsForEntry = (e: Pick<Entry, 'taskId'>, category: FieldHolder | undefined, task: Pick<Task, 'fields'> | undefined | null): FieldDef[] => resolveFields(category, e.taskId ? task : undefined);

/** Required fields (of this resolved list) that have no value. */
export const missingRequired = (fields: FieldDef[], data: FieldData): FieldDef[] => fields.filter((f) => f.required && isEmptyValue(data[f.key]));

/** Drop anything empty so a task that changes nothing stores nothing. */
export function tidyTaskFields(tf: TaskFields | undefined, category: FieldHolder | undefined): TaskFields | undefined {
  if (!tf) return undefined;
  const added = (tf.add ?? []).filter((f) => f.label.trim());
  const keys = new Set([...(category?.fields ?? []).map((f) => f.key), ...added.map((f) => f.key)]);
  const hide = (tf.hide ?? []).filter((k) => (category?.fields ?? []).some((f) => f.key === k));
  const required = (tf.required ?? []).filter((k) => keys.has(k) && !hide.includes(k));
  const order = (tf.order ?? []).filter((k) => keys.has(k) && !hide.includes(k));
  const out: TaskFields = {};
  if (added.length) out.add = added;
  if (hide.length) out.hide = hide;
  if (required.length) out.required = required;
  if (order.length) out.order = order;
  return Object.keys(out).length ? out : undefined;
}
