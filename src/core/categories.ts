import { T, t } from '../i18n';
import { DEFAULT_SEEDS } from './schema';
import type { Category, Entry, FieldDef, FieldType, ID } from './types';

/** Everything the category editor needs that is not drawing: what each field type is, rules, and where choices come from. */

export interface TypeInfo {
  type: FieldType;
  label: string;
  hint: string;
  /** Types that share a storage shape can be switched without losing what was already entered. */
  shape: 'text' | 'list' | 'number' | 'range' | 'checklist' | 'duration' | 'flag';
  options?: boolean;
  unit?: boolean;
}

export const FIELD_TYPES: TypeInfo[] = [
  { type: 'text', label: T('Short text'), hint: T('One line, with suggestions from earlier entries'), shape: 'text' },
  { type: 'longtext', label: T('Long text'), hint: T('A text area for notes, outcomes, ideas'), shape: 'text' },
  { type: 'select', label: T('Buttons'), hint: T('Tap one of a few choices'), shape: 'text', options: true },
  { type: 'dropdown', label: T('Dropdown'), hint: T('Pick one from a longer list'), shape: 'text', options: true },
  { type: 'multi', label: T('Multiple choice'), hint: T('Pick any number of choices'), shape: 'list', options: true },
  { type: 'checklist', label: T('Checklist'), hint: T('A list of items to tick off'), shape: 'checklist' },
  { type: 'people', label: T('Names or list'), hint: T('Several free-text items, such as people'), shape: 'list' },
  { type: 'number', label: T('Number'), hint: T('A value with an optional unit'), shape: 'number', unit: true },
  { type: 'range', label: T('From – to'), hint: T('Two numbers, like pages 120–138'), shape: 'range', unit: true },
  { type: 'rating', label: T('Rating'), hint: T('One to five'), shape: 'number' },
  { type: 'date', label: T('Date'), hint: T('A calendar date'), shape: 'text' },
  { type: 'time', label: T('Time of day'), hint: T('A clock time, like 14:30'), shape: 'text' },
  { type: 'duration', label: T('Duration'), hint: T('A length of time, like 1h 20m'), shape: 'duration' },
  { type: 'checkbox', label: T('Yes / no'), hint: T('A single tick box'), shape: 'flag' },
  { type: 'location', label: T('Place'), hint: T('A place, with suggestions from earlier entries'), shape: 'text' },
];

export const typeInfo = (t: FieldType): TypeInfo => FIELD_TYPES.find((x) => x.type === t) ?? FIELD_TYPES[0];

/** Types a saved field can be switched to without breaking the values already stored for it. */
export function compatibleTypes(t: FieldType): TypeInfo[] {
  const shape = typeInfo(t).shape;
  return FIELD_TYPES.filter((x) => x.shape === shape);
}

const baseKey = (label: string): string => {
  const words = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const k = words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
  return (k || 'field').slice(0, 30);
};

/** A stable storage key for a new field. It never changes when the label is renamed later. */
export function uniqueKey(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = baseKey(label);
  let k = base;
  for (let i = 2; used.has(k); i++) k = `${base}${i}`;
  return k;
}

export const splitOptions = (text: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\n|;/)) {
    const o = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (o && !seen.has(o.toLowerCase())) {
      seen.add(o.toLowerCase());
      out.push(o);
    }
  }
  return out.slice(0, 40);
};

export interface CategoryErrors {
  name?: string;
  /** Field key → message. */
  fields: Record<string, string>;
}

export function validateCategory(draft: Pick<Category, 'name' | 'fields'>, others: Pick<Category, 'name'>[]): CategoryErrors {
  const out: CategoryErrors = { fields: {} };
  const name = draft.name.trim();
  if (!name) out.name = t('Give the category a name.');
  else if (others.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) out.name = t('You already have a category with this name.');
  const seen = new Set<string>();
  for (const f of draft.fields) {
    const label = f.label.trim().toLowerCase();
    if (!label) out.fields[f.key] = t('Give this field a label.');
    else if (seen.has(label)) out.fields[f.key] = t('Another field already has this label.');
    else if (typeInfo(f.type).options && (f.source ?? 'list') === 'list' && !(f.options ?? []).length) out.fields[f.key] = t('Add at least one choice, or take choices from earlier entries.');
    else if (f.source === 'field' && !f.sourceRef) out.fields[f.key] = t('Choose which field to take values from.');
    seen.add(label);
  }
  return out;
}

export const hasErrors = (e: CategoryErrors): boolean => !!e.name || Object.keys(e.fields).length > 0;

/** Remove anything the editor should not persist (empty strings, defaults) and trim labels. */
export function tidyField(f: FieldDef): FieldDef {
  const out: FieldDef = { key: f.key, label: f.label.trim().replace(/\s+/g, ' ').slice(0, 40), type: f.type };
  const info = typeInfo(f.type);
  if (info.options) out.options = splitOptions((f.options ?? []).join('\n'));
  if (info.unit && f.unit?.trim()) out.unit = f.unit.trim().slice(0, 8);
  if ((f.type === 'text' || f.type === 'longtext' || f.type === 'people' || f.type === 'number') && f.placeholder?.trim()) out.placeholder = f.placeholder.trim().slice(0, 80);
  if (f.help?.trim()) out.help = f.help.trim().slice(0, 140);
  if (f.quick) out.quick = true;
  if (f.required) out.required = true;
  if (f.remember) out.remember = true;
  const sourced = info.options || f.type === 'text' || f.type === 'people';
  if (sourced && f.source && f.source !== 'list') {
    out.source = f.source;
    if (f.source === 'field' && f.sourceRef) out.sourceRef = f.sourceRef;
  }
  return out;
}

export const parseRef = (ref: string | undefined): { categoryId: ID; key: string } | null => {
  const i = ref ? ref.indexOf(':') : -1;
  return ref && i > 0 ? { categoryId: ref.slice(0, i), key: ref.slice(i + 1) } : null;
};

const norm = (s: string): string => s.trim().toLowerCase();

/** Values used for one field across entries, most recently used first. */
function usedValues(entries: Entry[], categoryId: ID | null, key: string, anyCategory = false): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const sorted = entries.filter((e) => !e.deleted && (anyCategory || e.categoryId === categoryId)).sort((a, b) => b.start - a.start);
  for (const e of sorted) {
    const v = e.data[key];
    const items: string[] = Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : [];
    for (const item of items) {
      const k = norm(item);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(item.trim());
    }
  }
  return out;
}

/** The earlier values a field may offer according to its data source (not including its own written options). */
export function sourceValues(entries: Entry[], categoryId: ID | null, field: FieldDef): string[] {
  if (field.source === 'history') return usedValues(entries, categoryId, field.key, field.type === 'people');
  if (field.source === 'field') {
    const ref = parseRef(field.sourceRef);
    if (ref) return usedValues(entries, ref.categoryId, ref.key);
  }
  return [];
}

/** All choices for a choice field: the options written in the editor first, then values from its data source. */
export function fieldOptions(entries: Entry[], categoryId: ID | null, field: FieldDef, extra: string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const o of [...(field.options ?? []), ...extra, ...sourceValues(entries, categoryId, field)]) {
    if (!seen.has(norm(o))) {
      seen.add(norm(o));
      out.push(o);
    }
  }
  return out;
}

/** Fields of other categories that could feed a data source, for the "take values from" picker. */
export function linkableFields(categories: Category[], exceptCategory: ID | null): { ref: string; label: string }[] {
  const out: { ref: string; label: string }[] = [];
  for (const c of categories) {
    if (c.id === exceptCategory) continue;
    for (const f of c.fields) if (f.type === 'text' || f.type === 'select' || f.type === 'dropdown' || f.type === 'multi' || f.type === 'people') out.push({ ref: `${c.id}:${f.key}`, label: `${c.name} › ${f.label}` });
  }
  return out;
}

export const seedFor = (id: ID): Category | undefined => {
  const s = DEFAULT_SEEDS.find((x) => x.id === id);
  return s ? { ...s, fields: s.fields.map((f) => ({ ...f })), createdAt: 0, updatedAt: 0 } : undefined;
};

/** Which fields of a category have values in saved entries (shown as a note before removing a field). */
export function fieldUsage(entries: Entry[], categoryId: ID, key: string): number {
  let n = 0;
  for (const e of entries) if (!e.deleted && e.categoryId === categoryId && e.data[key] !== undefined && e.data[key] !== null && e.data[key] !== '') n++;
  return n;
}
