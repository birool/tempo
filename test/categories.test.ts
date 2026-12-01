import { describe, expect, it } from 'vitest';
import { compatibleTypes, fieldOptions, hasErrors, splitOptions, tidyField, uniqueKey, validateCategory } from '../src/core/categories';
import { valueSuggestions } from '../src/core/suggest';
import { Store, emptySnapshot } from '../src/core/state';
import type { Entry, FieldDef } from '../src/core/types';

const NOW = new Date(2026, 10, 26, 22, 0, 0).getTime();
const entry = (over: Partial<Entry>): Entry => ({
  id: 'e' + Math.random().toString(36).slice(2), title: 'x', categoryId: 'cat-a', tags: [], start: NOW - 3600_000, end: NOW, pauses: [], data: {},
  note: '', source: 'timer', createdAt: NOW, updatedAt: NOW, ...over,
});

describe('field keys and choices', () => {
  it('makes readable unique keys that never collide', () => {
    expect(uniqueKey('Episode number', [])).toBe('episodeNumber');
    expect(uniqueKey('Episode number', ['episodeNumber'])).toBe('episodeNumber2');
    expect(uniqueKey('  ', [])).toBe('field');
    expect(uniqueKey('Çalışma süresi', [])).toMatch(/^[a-z0-9]+$/i);
  });
  it('splits one choice per line, dropping blanks and duplicates', () => {
    expect(splitOptions('Low\n\n normal \nlow\nHigh; Urgent')).toEqual(['Low', 'normal', 'High', 'Urgent']);
  });
  it('only lets a saved field change to a type that stores the same shape', () => {
    expect(compatibleTypes('select').map((t) => t.type)).toEqual(expect.arrayContaining(['text', 'longtext', 'dropdown', 'date']));
    expect(compatibleTypes('multi').map((t) => t.type)).toEqual(['multi', 'people']);
    expect(compatibleTypes('number').map((t) => t.type)).toEqual(['number', 'rating']);
    expect(compatibleTypes('checklist').map((t) => t.type)).toEqual(['checklist']);
  });
});

describe('validation', () => {
  const f = (over: Partial<FieldDef>): FieldDef => ({ key: 'k' + Math.random().toString(36).slice(2, 6), label: 'A', type: 'text', ...over });
  it('needs a name, unique among categories', () => {
    expect(validateCategory({ name: ' ', fields: [] }, []).name).toBeTruthy();
    expect(validateCategory({ name: 'work', fields: [] }, [{ name: 'Work' }]).name).toBeTruthy();
    expect(hasErrors(validateCategory({ name: 'Podcast', fields: [] }, [{ name: 'Work' }]))).toBe(false);
  });
  it('needs labels, unique labels, and choices for a fixed choice field', () => {
    const a = f({ label: '' });
    const b = f({ label: 'Mood', type: 'select', options: [] });
    const c = f({ label: 'mood' });
    const d = f({ label: 'Tone', type: 'select', options: [], source: 'history' });
    const e = f({ label: 'Link', type: 'dropdown', options: ['x'], source: 'field' });
    const r = validateCategory({ name: 'X', fields: [a, b, c, d, e] }, []);
    expect(r.fields[a.key]).toBeTruthy();
    expect(r.fields[b.key]).toMatch(/choice/i);
    expect(r.fields[c.key]).toMatch(/label/i);
    expect(r.fields[d.key]).toBeUndefined();
    expect(r.fields[e.key]).toBeTruthy();
  });
  it('tidies a field to only what applies to its type', () => {
    const t = tidyField({ key: 'a', label: '  Mood  ', type: 'select', options: ['a', 'A', 'b'], unit: 'km', placeholder: 'x', quick: false, source: 'list' });
    expect(t).toEqual({ key: 'a', label: 'Mood', type: 'select', options: ['a', 'b'] });
    expect(tidyField({ key: 'n', label: 'Dist', type: 'number', unit: ' km ', options: ['z'] })).toEqual({ key: 'n', label: 'Dist', type: 'number', unit: 'km' });
  });
});

describe('data sources', () => {
  const entries = [
    entry({ start: NOW - 3 * 3600_000, end: NOW - 2 * 3600_000, data: { mood: 'Calm', projects: ['Alpha', 'Beta'] } }),
    entry({ start: NOW - 2 * 3600_000, end: NOW - 3600_000, data: { mood: 'Tired', projects: ['Beta'] } }),
    entry({ categoryId: 'cat-b', data: { client: 'Acme', mood: 'Other-cat' } }),
  ];
  it('offers the written choices first, then earlier values when asked', () => {
    const base: FieldDef = { key: 'mood', label: 'Mood', type: 'select', options: ['Great', 'Calm'] };
    expect(fieldOptions(entries, 'cat-a', base)).toEqual(['Great', 'Calm']);
    expect(fieldOptions(entries, 'cat-a', { ...base, source: 'history' })).toEqual(['Great', 'Calm', 'Tired']);
  });
  it('can take values from another category’s field', () => {
    const f: FieldDef = { key: 'who', label: 'Client', type: 'dropdown', options: ['Me'], source: 'field', sourceRef: 'cat-b:client' };
    expect(fieldOptions(entries, 'cat-a', f)).toEqual(['Me', 'Acme']);
  });
  it('suggests text from linked fields and from its own history', () => {
    const own: FieldDef = { key: 'mood', label: 'Mood', type: 'text' };
    expect(valueSuggestions(entries, 'cat-a', own, '')).toEqual(['Tired', 'Calm']);
    const linked: FieldDef = { key: 'who', label: 'Who', type: 'text', source: 'field', sourceRef: 'cat-b:client' };
    expect(valueSuggestions(entries, 'cat-a', linked, 'ac')).toEqual(['Acme']);
  });
});

describe('saving categories', () => {
  it('creates, edits, hides and restores by name', () => {
    const st = new Store(emptySnapshot(0));
    const saved = st.saveCategory({ id: 'cat-new', name: 'Podcast', color: 2, aliases: ['pod'], fields: [{ key: 'ep', label: 'Episode', type: 'number' }], createdAt: 0, updatedAt: 0 }, 1000);
    expect(st.category('cat-new')?.fields).toHaveLength(1);
    expect(saved.updatedAt).toBeGreaterThan(0);
    st.archiveCategory('cat-new', 2000);
    expect(st.categories().some((c) => c.id === 'cat-new')).toBe(false);
    expect(st.ensureCategory('podcast', 3000).id).toBe('cat-new');
    expect(st.categories().some((c) => c.id === 'cat-new')).toBe(true);
    expect(st.dirty.categories).toBe(true);
  });
  it('hiding a default category survives a reload of defaults', () => {
    const st = new Store(emptySnapshot(0));
    st.archiveCategory('cat-travel', 5000);
    expect(st.categories().some((c) => c.id === 'cat-travel')).toBe(false);
    expect(st.snap.categories['cat-travel'].updatedAt).toBeGreaterThan(0);
  });
});
