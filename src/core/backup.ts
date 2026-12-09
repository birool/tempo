import type { Category, Entry, Goal, ID, Project, Reflection, Snapshot, Task } from './types';
import { fold } from './activities';
import { MIN } from './time';

/**
 * Getting data out of Tempo and back in, safely.
 *
 * A backup is one JSON file with everything. Import never replaces anything: it adds what is missing, skips what
 * is already there, and only updates an existing entry when the person asks for newer versions to win. The plan
 * is computed first (pure), shown as a preview, and applied only on confirmation, with one Undo.
 */

export const BACKUP_VERSION = 2;
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_ENTRIES = 200_000;

/* ---------- export ---------- */

export function toBackup(snap: Snapshot, now: number): string {
  return JSON.stringify(
    {
      app: 'tempo',
      version: BACKUP_VERSION,
      exportedAt: new Date(now).toISOString(),
      categories: Object.values(snap.categories).filter((c) => !c.deleted),
      entries: Object.values(snap.entries).filter((e) => !e.deleted && e.source !== 'sample'),
      tasks: Object.values(snap.tasks ?? {}).filter((t) => !t.deleted),
      projects: Object.values(snap.projects ?? {}).filter((p) => !p.deleted),
      goals: Object.values(snap.goals ?? {}).filter((g) => !g.deleted),
      reflections: Object.values(snap.reflections ?? {}),
      prefs: snap.prefs,
    },
    null,
    2,
  );
}

/* ---------- reading a file ---------- */

export interface BackupData {
  kind: 'tempo-json' | 'tempo-csv' | 'export-csv';
  entries: Entry[];
  categories: Category[];
  tasks: Task[];
  projects: Project[];
  goals: Goal[];
  reflections: Reflection[];
  /** Rows or items that could not be understood and were left out. */
  skipped: number;
  exportedAt?: string;
}

export type ParseResult = { ok: true; data: BackupData } | { ok: false; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** An entry from a file, with every field checked. Null when it has no usable start time. */
export function cleanEntry(raw: unknown, now: number): Entry | null {
  if (!isObj(raw)) return null;
  const start = num(raw.start);
  if (start === null || start < 0) return null;
  const end = raw.end === null || raw.end === undefined ? null : num(raw.end);
  if (end !== null && end < start) return null;
  const pauses = (Array.isArray(raw.pauses) ? raw.pauses : [])
    .filter(isObj)
    .map((p) => ({ start: num(p.start) ?? NaN, end: p.end === null ? null : num(p.end) ?? NaN }))
    .filter((p) => Number.isFinite(p.start) && (p.end === null || Number.isFinite(p.end)));
  const id = str(raw.id, 80);
  return {
    ...(raw as object),
    id,
    title: str(raw.title, 200),
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId : null,
    tags: (Array.isArray(raw.tags) ? raw.tags : []).filter((t): t is string => typeof t === 'string').slice(0, 30),
    start,
    end,
    pauses,
    data: isObj(raw.data) ? (raw.data as Entry['data']) : {},
    note: str(raw.note, 20_000),
    source: (typeof raw.source === 'string' ? raw.source : 'manual') as Entry['source'],
    createdAt: num(raw.createdAt) ?? now,
    updatedAt: num(raw.updatedAt) ?? now,
    deleted: false,
  } as Entry;
}

const hasId = <T extends { id?: unknown }>(x: T): boolean => typeof x.id === 'string' && x.id.length > 0;

/** A small CSV reader: quotes, doubled quotes, commas and line breaks inside cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

export function parseBackup(text: string, now: number, makeId: () => ID): ParseResult {
  const body = text.trim();
  if (!body) return { ok: false, reason: 'The file is empty.' };
  if (body.startsWith('{')) return parseJson(body, now);
  return parseCsvFile(body, now, makeId);
}

function parseJson(body: string, now: number): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'That file isn’t valid JSON. Was it cut short?' };
  }
  if (!isObj(raw) || raw.app !== 'tempo' || !Array.isArray(raw.entries)) return { ok: false, reason: 'This doesn’t look like a Tempo backup.' };
  if (raw.entries.length > MAX_ENTRIES) return { ok: false, reason: 'That file has more entries than Tempo can import at once.' };
  let skipped = 0;
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const r of raw.entries) {
    const e = cleanEntry(r, now);
    if (!e || !e.id || seen.has(e.id)) { skipped++; continue; }
    seen.add(e.id);
    entries.push(e);
  }
  const list = <T extends { id?: unknown }>(v: unknown): T[] => {
    const out: T[] = [];
    for (const x of Array.isArray(v) ? v : []) {
      if (isObj(x) && hasId(x)) out.push({ ...x, deleted: false } as unknown as T);
      else skipped++;
    }
    return out;
  };
  const reflections = (Array.isArray(raw.reflections) ? raw.reflections : []).filter((r): r is Reflection => isObj(r) && typeof r.week === 'string');
  return {
    ok: true,
    data: {
      kind: 'tempo-json',
      entries,
      categories: list<Category>(raw.categories).map((c) => ({ ...c, name: str(c.name, 40), aliases: Array.isArray(c.aliases) ? c.aliases : [], fields: Array.isArray(c.fields) ? c.fields : [] })).filter((c) => c.name),
      tasks: list<Task>(raw.tasks),
      projects: list<Project>(raw.projects),
      goals: list<Goal>(raw.goals),
      reflections,
      skipped,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : undefined,
    },
  };
}

function parseCsvFile(body: string, now: number, makeId: () => ID): ParseResult {
  const rows = parseCsv(body);
  if (rows.length < 2) return { ok: false, reason: 'There are no rows in that file.' };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string): number => head.indexOf(name);
  const entries: Entry[] = [];
  const categories = new Map<string, Category>();
  let skipped = 0;

  // A raw export of the entries table: one JSON entry per row, in a "payload" column.
  const pay = col('payload');
  if (pay >= 0) {
    for (const r of rows.slice(1)) {
      try {
        const e = cleanEntry(JSON.parse(r[pay]), now);
        const del = col('deleted_at');
        if (!e || !e.id || (del >= 0 && r[del])) { skipped++; continue; }
        entries.push(e);
      } catch {
        skipped++;
      }
    }
    return { ok: true, data: { kind: 'export-csv', entries, categories: [], tasks: [], projects: [], goals: [], reflections: [], skipped } };
  }

  // Tempo's own spreadsheet export.
  const iStart = col('start'), iEnd = col('end'), iTitle = col('title');
  if (iStart < 0 || iTitle < 0) return { ok: false, reason: 'This doesn’t look like a Tempo file. A spreadsheet needs "start" and "title" columns.' };
  const iCat = col('category'), iTags = col('tags'), iNote = col('note'), iKind = col('kind');
  for (const r of rows.slice(1)) {
    const start = Date.parse(r[iStart]);
    const end = iEnd >= 0 && r[iEnd] ? Date.parse(r[iEnd]) : null;
    if (!Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end < start))) { skipped++; continue; }
    let categoryId: ID | null = null;
    const catName = iCat >= 0 ? r[iCat].trim() : '';
    if (catName) {
      const key = fold(catName);
      let c = categories.get(key);
      if (!c) {
        c = { id: `import-${key.replace(/\s+/g, '-')}`, name: catName.slice(0, 40), color: 0, aliases: [], fields: [], createdAt: now, updatedAt: now } as Category;
        categories.set(key, c);
      }
      categoryId = c.id;
    }
    entries.push({
      id: makeId(), title: r[iTitle].slice(0, 200), categoryId, tags: iTags >= 0 ? r[iTags].split(/\s+/).filter(Boolean) : [],
      start, end, pauses: [], data: {}, note: iNote >= 0 ? r[iNote].slice(0, 20_000) : '', source: 'manual', createdAt: now, updatedAt: now,
      ...(iKind >= 0 && (r[iKind] === 'context' || r[iKind] === 'secondary') ? { kind: r[iKind] } : {}),
    } as Entry);
  }
  return { ok: true, data: { kind: 'tempo-csv', entries, categories: [...categories.values()], tasks: [], projects: [], goals: [], reflections: [], skipped } };
}

/* ---------- planning an import ---------- */

export interface ImportOptions {
  /** Also replace entries you already have with the file's version when the file's is newer. Off by default. */
  updateNewer: boolean;
}

export interface ImportPlan {
  addEntries: Entry[];
  updateEntries: { before: Entry; after: Entry }[];
  /** Already there and the same. */
  same: number;
  /** Already there but different, and left alone (yours is kept). */
  keptYours: number;
  /** Different id, same title and start minute: treated as the same entry. */
  duplicates: number;
  /** You deleted it earlier, so it stays deleted. */
  deletedByYou: number;
  /** New entries that run over entries you already have. */
  overlaps: number;
  addCategories: Category[];
  addTasks: Task[];
  addProjects: Project[];
  addGoals: Goal[];
  addReflections: Reflection[];
  range: { from: number; to: number } | null;
  skipped: number;
}

/** The same text for the same entry however its keys happen to be ordered, ignoring when it was saved and the deleted flag. */
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const core = (e: Entry): string => stable({ ...e, updatedAt: 0, createdAt: 0, deleted: undefined });

export function planImport(snap: Snapshot, data: BackupData, opts: ImportOptions, now: number): ImportPlan {
  void now;
  // Categories: the same id, else the same name (ignoring case and accents), else a new one.
  const liveCats = Object.values(snap.categories).filter((c) => !c.deleted);
  const byName = new Map(liveCats.map((c) => [fold(c.name), c.id]));
  const map = new Map<ID, ID>();
  const addCategories: Category[] = [];
  for (const c of data.categories) {
    if (snap.categories[c.id] && !snap.categories[c.id].deleted) map.set(c.id, c.id);
    else if (byName.has(fold(c.name))) map.set(c.id, byName.get(fold(c.name)) as ID);
    else {
      addCategories.push(c);
      byName.set(fold(c.name), c.id);
      map.set(c.id, c.id);
    }
  }
  const remap = <T extends { categoryId?: ID | null }>(x: T): T => (x.categoryId && map.has(x.categoryId) ? { ...x, categoryId: map.get(x.categoryId) as ID } : x);
  const known = new Set(Object.keys(snap.categories));
  const fixCat = (e: Entry): Entry => {
    const r = remap(e);
    // A category the file does not describe and you do not have: leave the entry uncategorised rather than point at nothing.
    return r.categoryId && !known.has(r.categoryId) && !addCategories.some((c) => c.id === r.categoryId) ? { ...r, categoryId: null } : r;
  };

  const live = Object.values(snap.entries).filter((e) => !e.deleted);
  const key = (e: Pick<Entry, 'start' | 'title' | 'kind'>): string => `${e.kind ?? ''}|${Math.floor(e.start / MIN)}|${fold(e.title)}`;
  const liveKeys = new Set(live.map(key));
  const day = (t: number): number => Math.floor(t / 86_400_000);
  const byDay = new Map<number, Entry[]>();
  for (const e of live.filter((x) => !x.kind)) byDay.set(day(e.start), [...(byDay.get(day(e.start)) ?? []), e]);
  const overlapsLive = (e: Entry): boolean => {
    // Contexts and secondary activities are meant to overlap primary time.
    if (e.kind) return false;
    const end = e.end ?? e.start;
    for (let d = day(e.start) - 1; d <= day(end) + 1; d++) {
      for (const o of byDay.get(d) ?? []) if (o.end !== null && o.start < end && e.start < o.end) return true;
    }
    return false;
  };

  const plan: ImportPlan = {
    addEntries: [], updateEntries: [], same: 0, keptYours: 0, duplicates: 0, deletedByYou: 0, overlaps: 0,
    addCategories, addTasks: [], addProjects: [], addGoals: [], addReflections: [], range: null, skipped: data.skipped,
  };
  const batchKeys = new Set<string>();
  for (const raw of data.entries) {
    const e = fixCat(raw);
    const mine = snap.entries[e.id];
    if (mine) {
      if (mine.deleted) plan.deletedByYou++;
      else if (core(mine) === core({ ...e, categoryId: e.categoryId })) plan.same++;
      else if (opts.updateNewer && e.updatedAt > mine.updatedAt) plan.updateEntries.push({ before: mine, after: { ...e, createdAt: mine.createdAt } });
      else plan.keptYours++;
      continue;
    }
    const k = key(e);
    if (liveKeys.has(k) || batchKeys.has(k)) { plan.duplicates++; continue; }
    batchKeys.add(k);
    if (overlapsLive(e)) plan.overlaps++;
    plan.addEntries.push(e);
    plan.range = plan.range ? { from: Math.min(plan.range.from, e.start), to: Math.max(plan.range.to, e.end ?? e.start) } : { from: e.start, to: e.end ?? e.start };
  }
  const missing = <T extends { id: ID }>(list: T[], have: Record<ID, T | undefined> | undefined): T[] => list.filter((x) => !have?.[x.id]);
  plan.addTasks = missing(data.tasks, snap.tasks).map(remap);
  plan.addProjects = missing(data.projects, snap.projects).map(remap);
  plan.addGoals = missing(data.goals, snap.goals);
  plan.addReflections = data.reflections.filter((r) => !snap.reflections?.[r.week]);
  return plan;
}

/** Whether applying the plan would change anything. */
export const isEmptyPlan = (p: ImportPlan): boolean =>
  !p.addEntries.length && !p.updateEntries.length && !p.addCategories.length && !p.addTasks.length && !p.addProjects.length && !p.addGoals.length && !p.addReflections.length;
