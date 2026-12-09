// src\core\state.ts
import type { Category, Entry, EntrySource, FieldData, Goal, ID, Prefs, Project, Reflection, Snapshot, Task } from './types';
import { DEFAULT_PREFS, colorForName, seedCategories } from './schema';
import { addDays, atHour, dayChange, isPaused, isRunning, pauseEntry, resumeEntry, setDayChange, startOfDay, stopEntry, weekKey } from './time';

export const newId = (): ID =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export function emptySnapshot(now: number): Snapshot {
  return { entries: {}, categories: seedCategories(now), prefs: { ...DEFAULT_PREFS }, goals: {}, reflections: {}, tasks: {}, projects: {} };
}

/* ---------- merge (last write wins per item) ---------- */

export interface MergeResult {
  merged: Snapshot;
  /** Things where local is newer than (or missing from) remote and so must be pushed. */
  push: { entries: ID[]; categories: boolean; prefs: boolean };
}

export function mergeSnapshots(local: Snapshot, remote: Partial<Snapshot>, now: number): MergeResult {
  const entries: Record<ID, Entry> = { ...local.entries };
  const pushEntries: ID[] = [];
  const remoteEntries = remote.entries ?? {};
  for (const [id, r] of Object.entries(remoteEntries)) {
    const l = entries[id];
    if (!l || r.updatedAt > l.updatedAt) entries[id] = r;
  }
  for (const [id, l] of Object.entries(local.entries)) {
    const r = remoteEntries[id];
    if (!r || l.updatedAt > r.updatedAt) pushEntries.push(id);
  }

  const categories: Record<ID, Category> = { ...local.categories };
  let pushCategories = false;
  const remoteCats = remote.categories ?? {};
  for (const [id, r] of Object.entries(remoteCats)) {
    const l = categories[id];
    if (!l || r.updatedAt > l.updatedAt) categories[id] = r;
  }
  for (const [id, l] of Object.entries(local.categories)) {
    const r = remoteCats[id];
    if (l.updatedAt > (r?.updatedAt ?? -1) && l.updatedAt > 0) pushCategories = true;
    if (!r && l.updatedAt > 0) pushCategories = true;
  }

  // Goals, reflections and tasks travel in the same document as categories, so they share its push flag.
  const goals: Record<ID, Goal> = { ...local.goals };
  const remoteGoals = remote.goals ?? {};
  for (const [id, r] of Object.entries(remoteGoals)) if (!goals[id] || r.updatedAt > goals[id].updatedAt) goals[id] = r;
  for (const [id, l] of Object.entries(local.goals)) if (l.updatedAt > (remoteGoals[id]?.updatedAt ?? -1)) pushCategories = true;
  const reflections: Record<string, Reflection> = { ...local.reflections };
  const remoteRefl = remote.reflections ?? {};
  for (const [k, r] of Object.entries(remoteRefl)) if (!reflections[k] || r.updatedAt > reflections[k].updatedAt) reflections[k] = r;
  for (const [k, l] of Object.entries(local.reflections)) if (l.updatedAt > (remoteRefl[k]?.updatedAt ?? -1)) pushCategories = true;

  const tasks: Record<ID, Task> = { ...(local.tasks ?? {}) };
  const remoteTasks = remote.tasks ?? {};
  for (const [id, r] of Object.entries(remoteTasks)) if (!tasks[id] || r.updatedAt > tasks[id].updatedAt) tasks[id] = r;
  for (const [id, l] of Object.entries(local.tasks ?? {})) if (l.updatedAt > (remoteTasks[id]?.updatedAt ?? -1)) pushCategories = true;

  const projects: Record<ID, Project> = { ...(local.projects ?? {}) };
  const remoteProjects = remote.projects ?? {};
  for (const [id, r] of Object.entries(remoteProjects)) if (!projects[id] || r.updatedAt > projects[id].updatedAt) projects[id] = r;
  for (const [id, l] of Object.entries(local.projects ?? {})) if (l.updatedAt > (remoteProjects[id]?.updatedAt ?? -1)) pushCategories = true;

  let prefs = local.prefs;
  let pushPrefs = false;
  if (remote.prefs && remote.prefs.updatedAt > local.prefs.updatedAt) prefs = remote.prefs;
  else if (local.prefs.updatedAt > (remote.prefs?.updatedAt ?? 0)) pushPrefs = true;

  const merged: Snapshot = { entries, categories, prefs, goals, reflections, tasks, projects };
  const fixed = normalizeRunning(merged, now);
  for (const id of fixed) if (!pushEntries.includes(id)) pushEntries.push(id);
  return { merged, push: { entries: pushEntries, categories: pushCategories, prefs: pushPrefs } };
}

/**
 * At most one running entry of each kind (one primary activity, one context, one secondary activity): when two
 * devices both started one, the later start wins and the earlier is stopped.
 */
export function normalizeRunning(snap: Snapshot, now: number): ID[] {
  const changed: ID[] = [];
  for (const kind of [undefined, 'context', 'secondary'] as const) {
    const running = Object.values(snap.entries).filter((e) => !e.deleted && !e.inbox && e.kind === kind && isRunning(e)).sort((a, b) => a.start - b.start);
    for (let i = 0; i < running.length - 1; i++) {
      const stopped = { ...stopEntry(running[i], running[i + 1].start), updatedAt: now };
      snap.entries[stopped.id] = stopped;
      changed.push(stopped.id);
    }
  }
  return changed;
}

/* ---------- sample day ---------- */

type SampleRow = [number, number, number, number, string, string, FieldData?, [number, number]?];

export function buildSample(now: number): { entries: Entry[]; day: number } {
  const today = startOfDay(now);
  const target = new Date(now).getHours() >= 12 ? today : addDays(today, -1);
  // [startHour, startMin, endHour, endMin, title, categoryId, data, pause(minutes after start, length)]
  const rows: SampleRow[] = [
    [7, 30, 8, 10, 'Morning run', 'cat-exercise', { exerciseType: 'Run', intensity: 3, distance: 5 }],
    [8, 30, 8, 55, 'Atomic Habits', 'cat-reading', { book: 'Atomic Habits', pages: [120, 138] }],
    [9, 10, 10, 40, 'Timeline view prototype', 'cat-work', { project: 'Tempo', workType: 'Development', priority: 'High' }],
    [11, 5, 11, 50, 'Weekly sync', 'cat-meetings', { meetingType: 'Team', participants: ['Ada', 'Mert'] }],
    [12, 30, 13, 10, 'Lunch', 'cat-rest'],
    [13, 15, 15, 30, 'API client refactor', 'cat-work', { project: 'Tempo', workType: 'Development' }, [55, 15]],
    [16, 10, 17, 0, 'Spanish past tense drills', 'cat-learning', { subject: 'Spanish', resource: 'Language app', progress: 40 }],
    [18, 30, 19, 0, 'Cooking dinner', 'cat-household'],
  ];
  const out: Entry[] = [];
  const dayOffsets = [0, -1, -2];
  dayOffsets.forEach((off, di) => {
    const day = addDays(target, off);
    rows.forEach((r, ri) => {
      if (di > 0 && ri % 3 === 1) return; // earlier days are a little sparser
      const s = atHour(day, r[0]) + r[1] * 60_000;
      const e = atHour(day, r[2]) + r[3] * 60_000;
      if (e > now - 60_000) return;
      const pause = r[7] ? { start: s + r[7][0] * 60_000, end: s + (r[7][0] + r[7][1]) * 60_000 } : null;
      out.push({
        id: `sample-${di}-${ri}`, title: r[4], categoryId: r[5], tags: [], start: s, end: e,
        pauses: pause ? [pause] : [], data: r[6] ?? {}, note: '', source: 'sample', createdAt: now, updatedAt: now,
      });
    });
  });
  return { entries: out, day: target };
}

/* ---------- the store ---------- */

export type SyncState = 'local' | 'connecting' | 'synced' | 'saving' | 'error';

export interface Dirty {
  weeks: Set<string>;
  categories: boolean;
  prefs: boolean;
}

export interface AwayInfo {
  from: number;
  to: number;
}

export interface StartInput {
  title: string;
  categoryId: ID | null;
  tags?: string[];
  data?: FieldData;
  note?: string;
  start?: number;
  source?: EntrySource;
  /** The planned task this timer works on. */
  taskId?: ID;
  /** The project this time counts toward. */
  projectId?: ID;
}

type Listener = () => void;

export class Store {
  snap: Snapshot;
  loaded = false;
  sync: SyncState = 'local';
  away: AwayInfo | null = null;
  dirty: Dirty = { weeks: new Set(), categories: false, prefs: false };
  onDirty: () => void = () => {};
  /** Called when a load, merge or setting moves the hour at which days begin, so views pinned to "today" can re-aim. */
  onDayChange: () => void = () => {};
  private listeners = new Set<Listener>();
  private version = 0;

  constructor(snap: Snapshot) {
    this.snap = snap;
    setDayChange(snap.prefs?.dayChange);
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;

  private emit(): void {
    // Every way the snapshot can change (load, sync merge, settings) passes through here, so the day change is always current.
    const before = dayChange();
    setDayChange(this.snap.prefs?.dayChange);
    const moved = dayChange() !== before;
    this.version++;
    if (moved) this.onDayChange();
    this.listeners.forEach((l) => l());
  }

  /* ----- reads ----- */
  entries(): Entry[] {
    return Object.values(this.snap.entries).filter((e) => !e.deleted && !e.inbox && !e.kind);
  }
  /** Where time happened (Café, Office). Never counted as time. Oldest first. */
  contexts(): Entry[] {
    return Object.values(this.snap.entries).filter((e) => !e.deleted && !e.inbox && e.kind === 'context').sort((a, b) => a.start - b.start);
  }
  /** Things done alongside the primary activity. Never added to elapsed time. Oldest first. */
  secondaries(): Entry[] {
    return Object.values(this.snap.entries).filter((e) => !e.deleted && !e.inbox && e.kind === 'secondary').sort((a, b) => a.start - b.start);
  }
  runningContext(): Entry | undefined {
    return this.contexts().find((e) => isRunning(e));
  }
  runningSecondary(): Entry | undefined {
    return this.secondaries().find((e) => isRunning(e));
  }
  /** Notes waiting to be placed in the day, newest first. */
  inboxItems(): Entry[] {
    return Object.values(this.snap.entries).filter((e) => !e.deleted && e.inbox).sort((a, b) => b.createdAt - a.createdAt);
  }
  categories(): Category[] {
    return Object.values(this.snap.categories).filter((c) => !c.deleted);
  }
  category(id: ID | null): Category | undefined {
    return id ? this.snap.categories[id] : undefined;
  }
  areasOf(p: Project): Category[] {
    return (p.categoryIds ?? (p.categoryId ? [p.categoryId] : []))
      .map((id) => this.category(id))
      .filter((c): c is Category => !!c);
  }
  running(): Entry | undefined {
    return this.entries().find((e) => isRunning(e));
  }
  hasSamples(): boolean {
    return this.entries().some((e) => e.source === 'sample');
  }

  /* ----- lifecycle ----- */
  hydrate(snap: Snapshot): void {
    this.snap = snap;
    this.loaded = true;
    this.emit();
  }
  setSync(s: SyncState): void {
    if (this.sync === s) return;
    this.sync = s;
    this.emit();
  }
  setAway(a: AwayInfo | null): void {
    this.away = a;
    this.emit();
  }
  /** Apply a merge result from the cloud without re-marking everything dirty. */
  applyMerge(r: MergeResult): void {
    this.snap = r.merged;
    for (const id of r.push.entries) {
      const e = r.merged.entries[id];
      if (e) this.dirty.weeks.add(weekKey(e.start));
    }
    if (r.push.categories) this.dirty.categories = true;
    if (r.push.prefs) this.dirty.prefs = true;
    this.loaded = true;
    this.emit();
    if (this.hasDirty()) this.onDirty();
  }
  hasDirty(): boolean {
    return this.dirty.weeks.size > 0 || this.dirty.categories || this.dirty.prefs;
  }
  takeDirty(): Dirty {
    const d = this.dirty;
    this.dirty = { weeks: new Set(), categories: false, prefs: false };
    return d;
  }
  restoreDirty(d: Dirty): void {
    d.weeks.forEach((w) => this.dirty.weeks.add(w));
    this.dirty.categories ||= d.categories;
    this.dirty.prefs ||= d.prefs;
  }

  /* ----- writes ----- */
  private putEntry(e: Entry, previous?: Entry): void {
    this.snap = { ...this.snap, entries: { ...this.snap.entries, [e.id]: e } };
    this.dirty.weeks.add(weekKey(e.start));
    if (previous) this.dirty.weeks.add(weekKey(previous.start));
  }
  private batching = 0;
  private batchedChange = false;
  private changed(): void {
    if (this.batching > 0) {
      this.batchedChange = true;
      return;
    }
    this.emit();
    this.onDirty();
  }

  /**
   * Run several writes as one logical change: listeners and sync hear about it once, at the end, and if anything
   * throws the snapshot goes back to exactly what it was, so a half-saved catch-up can never reach the outbox.
   */
  batch<T>(fn: () => T): T {
    const snap = this.snap;
    this.batching++;
    try {
      return fn();
    } catch (err) {
      this.snap = snap;
      this.batchedChange = true;
      throw err;
    } finally {
      this.batching--;
      if (this.batching === 0 && this.batchedChange) {
        this.batchedChange = false;
        this.changed();
      }
    }
  }

  startEntry(input: StartInput, now: number): Entry {
    const start = Math.min(input.start ?? now, now);
    const current = this.running();
    if (current) {
      // A start inside the running entry cuts it there. A backdated start from before the running entry began
      // would leave it with no time at all, so it is stopped now instead and the two overlap (the UI flags that).
      const cutAt = start > current.start ? start : now;
      this.putEntry({ ...stopEntry(current, cutAt), updatedAt: now }, current);
    }
    const e: Entry = {
      id: newId(), title: input.title.trim(), categoryId: input.categoryId, tags: input.tags ?? [], start, end: null,
      pauses: [], data: input.data ?? {}, note: input.note ?? '', source: input.source ?? 'timer', createdAt: now, updatedAt: now,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    // The same thing cannot be both the main activity and the one beside it: the secondary one is finished.
    const side = this.runningSecondary();
    if (side && side.title.trim().toLowerCase() === e.title.toLowerCase() && side.categoryId === e.categoryId) this.putEntry({ ...stopEntry(side, start), updatedAt: now }, side);
    this.putEntry(e);
    this.changed();
    return e;
  }

  /**
   * Record a finished context or secondary activity. A fixed `id` makes saving it again (a retry, or a second device
   * saving the same catch-up) overwrite the same record rather than add a second one.
   */
  logKind(kind: 'context' | 'secondary', input: StartInput & { end: number; id?: ID }, now: number): Entry {
    const start = input.start ?? now;
    const prev = input.id ? this.snap.entries[input.id] : undefined;
    const e: Entry = {
      id: input.id ?? newId(), kind, title: input.title.trim(), categoryId: input.categoryId, tags: input.tags ?? [], start, end: Math.max(input.end, start),
      pauses: [], data: input.data ?? {}, note: input.note ?? '', source: input.source ?? 'gap', createdAt: prev?.createdAt ?? now, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    this.putEntry(e, prev);
    this.changed();
    return e;
  }

  logEntry(input: StartInput & { end: number; id?: ID }, now: number): Entry {
    const prev = input.id ? this.snap.entries[input.id] : undefined;
    const e: Entry = {
      id: input.id ?? newId(), title: input.title.trim(), categoryId: input.categoryId, tags: input.tags ?? [], start: input.start ?? now,
      end: Math.max(input.end, input.start ?? now), pauses: [], data: input.data ?? {}, note: input.note ?? '',
      source: input.source ?? 'manual', createdAt: prev?.createdAt ?? now, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    this.putEntry(e, prev);
    this.changed();
    return e;
  }

  stopRunning(now: number, at?: number): Entry | undefined {
    const cur = this.running();
    if (!cur) return;
    const e = { ...stopEntry(cur, at ?? now), updatedAt: now };
    this.putEntry(e, cur);
    // A secondary activity only exists beside a primary one. The context stays: you are still where you are.
    const side = this.runningSecondary();
    if (side) this.putEntry(side.start >= e.end! ? { ...side, deleted: true, updatedAt: now } : { ...stopEntry(side, e.end!), updatedAt: now }, side);
    this.away = null;
    this.changed();
    return e;
  }

  /* ----- contexts and secondary activities ----- */

  /** Start a context. A running one is ended at the same moment (you moved), and the primary activity is left alone. */
  startContext(input: { title: string; start?: number; categoryId?: ID | null }, now: number): Entry {
    const start = Math.min(input.start ?? now, now);
    const current = this.runningContext();
    if (current) this.putEntry({ ...stopEntry(current, start > current.start ? start : now), updatedAt: now }, current);
    const e: Entry = {
      id: newId(), kind: 'context', title: input.title.trim().replace(/\s+/g, ' ').slice(0, 60), categoryId: input.categoryId ?? null, tags: [], start, end: null,
      pauses: [], data: {}, note: '', source: 'timer', createdAt: now, updatedAt: now,
    };
    this.putEntry(e);
    this.changed();
    return e;
  }

  /** End the running context. The primary activity keeps running. */
  endContext(now: number, at?: number): Entry | undefined {
    const cur = this.runningContext();
    if (!cur) return;
    const e = { ...stopEntry(cur, at ?? now), updatedAt: now };
    this.putEntry(e, cur);
    this.changed();
    return e;
  }

  /** Start the secondary activity (one at a time). Needs a running primary activity to sit beside. */
  startSecondary(input: StartInput, now: number): Entry | undefined {
    if (!this.running()) return;
    const start = Math.min(input.start ?? now, now);
    const current = this.runningSecondary();
    if (current) this.putEntry({ ...stopEntry(current, start > current.start ? start : now), updatedAt: now }, current);
    const e: Entry = {
      id: newId(), kind: 'secondary', title: input.title.trim(), categoryId: input.categoryId, tags: input.tags ?? [], start, end: null,
      pauses: [], data: input.data ?? {}, note: input.note ?? '', source: input.source ?? 'timer', createdAt: now, updatedAt: now,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    this.putEntry(e);
    this.changed();
    return e;
  }

  /** Stop the secondary activity. The primary activity keeps running. */
  stopSecondary(now: number, at?: number): Entry | undefined {
    const cur = this.runningSecondary();
    if (!cur) return;
    const e = { ...stopEntry(cur, at ?? now), updatedAt: now };
    this.putEntry(e, cur);
    this.changed();
    return e;
  }

  /**
   * Make the secondary activity the primary one: the old primary ends at this moment, the secondary stops being a
   * secondary and a primary activity with the same title, category, task and project starts. The context is untouched.
   */
  promoteSecondary(now: number): Entry | undefined {
    const side = this.runningSecondary();
    if (!side) return;
    const prev = this.running();
    if (prev) this.putEntry({ ...stopEntry(prev, now), updatedAt: now }, prev);
    this.putEntry({ ...stopEntry(side, now), updatedAt: now }, side);
    const e: Entry = {
      id: newId(), title: side.title, categoryId: side.categoryId, tags: side.tags, start: now, end: null, pauses: [], data: side.data, note: '',
      source: 'timer', createdAt: now, updatedAt: now,
      ...(side.taskId ? { taskId: side.taskId } : {}),
      ...(side.projectId ? { projectId: side.projectId } : {}),
    };
    this.putEntry(e);
    this.changed();
    return e;
  }

  togglePause(now: number): void {
    const cur = this.running();
    if (!cur) return;
    this.putEntry(isPaused(cur) ? { ...resumeEntry(cur, now), updatedAt: now } : { ...pauseEntry(cur, now), updatedAt: now });
    this.changed();
  }

  /** Reopen a just-stopped entry (undo of Stop) when nothing else is running. */
  reopen(id: ID, now: number): boolean {
    const e = this.snap.entries[id];
    if (!e || this.running()) return false;
    this.putEntry({ ...e, end: null, updatedAt: now }, e);
    this.changed();
    return true;
  }

  /** Reopen a just-ended context or secondary activity (undo), when no other of its kind is running. */
  reopenKind(id: ID, now: number): boolean {
    const e = this.snap.entries[id];
    if (!e || !e.kind) return false;
    if (e.kind === 'context' ? this.runningContext() : this.runningSecondary()) return false;
    this.putEntry({ ...e, end: null, updatedAt: now }, e);
    this.changed();
    return true;
  }

  updateEntry(id: ID, patch: Partial<Entry>, now: number): Entry | undefined {
    const prev = this.snap.entries[id];
    if (!prev) return;
    const e = { ...prev, ...patch, id, updatedAt: now };
    this.putEntry(e, prev);
    this.changed();
    return e;
  }

  upsertMany(items: Entry[], now: number): void {
    for (const it of items) this.putEntry({ ...it, updatedAt: now }, this.snap.entries[it.id]);
    this.changed();
  }

  removeEntry(id: ID, now: number): Entry | undefined {
    const prev = this.snap.entries[id];
    if (!prev) return;
    this.putEntry({ ...prev, deleted: true, updatedAt: now }, prev);
    this.changed();
    return prev;
  }

  restoreEntry(prev: Entry, now: number): void {
    this.putEntry({ ...prev, deleted: false, updatedAt: now }, prev);
    this.changed();
  }

  /** Find a category by name (case-insensitive) or create it. A hidden category of that name comes back. */
  ensureCategory(name: string, now: number): Category {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 40);
    const live = this.categories().find((c) => c.name.toLowerCase() === clean.toLowerCase());
    if (live) return live;
    const hidden = Object.values(this.snap.categories).find((c) => c.deleted && c.name.toLowerCase() === clean.toLowerCase());
    if (hidden) return this.saveCategory({ ...hidden, deleted: false }, now);
    return this.saveCategory({
      id: 'cat-' + newId(), name: clean, color: colorForName(clean), aliases: [], fields: [], createdAt: now, updatedAt: now,
    }, now);
  }

  /** Create or replace a category (name, colour, aliases and its field definitions). */
  saveCategory(cat: Category, now: number): Category {
    const saved: Category = { ...cat, updatedAt: Math.max(now, cat.updatedAt + 1), createdAt: cat.createdAt || now };
    this.snap = { ...this.snap, categories: { ...this.snap.categories, [saved.id]: saved } };
    this.dirty.categories = true;
    this.changed();
    return saved;
  }

  /** Hide a category from every picker. Entries keep it, and typing its name again brings it back. */
  archiveCategory(id: ID, now: number): Category | undefined {
    const prev = this.snap.categories[id];
    if (!prev) return;
    this.saveCategory({ ...prev, deleted: true }, now);
    return prev;
  }

  /** Create or replace a goal. */
  saveGoal(goal: Goal, now: number): Goal {
    const saved: Goal = { ...goal, createdAt: goal.createdAt || now, updatedAt: Math.max(now, goal.updatedAt + 1) };
    this.snap = { ...this.snap, goals: { ...this.snap.goals, [saved.id]: saved } };
    this.dirty.categories = true;
    this.changed();
    return saved;
  }

  removeGoal(id: ID, now: number): Goal | undefined {
    const prev = this.snap.goals[id];
    if (!prev) return;
    this.saveGoal({ ...prev, deleted: true }, now);
    return prev;
  }

  goals(): Goal[] {
    return Object.values(this.snap.goals).filter((g) => !g.deleted);
  }

  reflection(week: string): Reflection | undefined {
    return this.snap.reflections[week];
  }

  saveReflection(r: Omit<Reflection, 'updatedAt'>, now: number): void {
    const prev = this.snap.reflections[r.week];
    const next: Reflection = { ...r, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1) };
    this.snap = { ...this.snap, reflections: { ...this.snap.reflections, [r.week]: next } };
    this.dirty.categories = true;
    this.changed();
  }

  /* ----- tasks ----- */
  tasks(): Task[] {
    return Object.values(this.snap.tasks ?? {}).filter((t) => !t.deleted);
  }

  /** Create or replace a task. The stamp always moves forward, so the newest edit wins everywhere. */
  saveTask(task: Task, now: number): Task {
    return this.saveTasks([task], now)[0];
  }

  /** Several tasks in one change (a reorder, a carry-over), so the screen updates and saves once. */
  saveTasks(list: Task[], now: number): Task[] {
    const current = this.snap.tasks ?? {};
    const next = { ...current };
    const saved = list.map((t) => {
      const prev = current[t.id];
      const s: Task = { ...t, createdAt: t.createdAt || now, updatedAt: Math.max(now, (prev?.updatedAt ?? t.updatedAt) + 1) };
      next[s.id] = s;
      return s;
    });
    this.snap = { ...this.snap, tasks: next };
    this.dirty.categories = true;
    this.changed();
    return saved;
  }

  /* ----- projects ----- */
  projects(): Project[] {
    return Object.values(this.snap.projects ?? {}).filter((p) => !p.deleted);
  }

  project(id: ID | null | undefined): Project | undefined {
    const p = id ? this.snap.projects?.[id] : undefined;
    return p && !p.deleted ? p : undefined;
  }

  saveProject(project: Project, now: number): Project {
    const prev = this.snap.projects?.[project.id];
    const saved: Project = { ...project, createdAt: project.createdAt || now, updatedAt: Math.max(now, (prev?.updatedAt ?? project.updatedAt) + 1) };
    this.snap = { ...this.snap, projects: { ...(this.snap.projects ?? {}), [saved.id]: saved } };
    this.dirty.categories = true;
    this.changed();
    return saved;
  }

  removeTask(id: ID, now: number): Task | undefined {
    const prev = this.snap.tasks?.[id];
    if (!prev) return;
    this.saveTask({ ...prev, deleted: true }, now);
    return prev;
  }

  setPrefs(p: Partial<Prefs>, now: number): void {
    this.snap = { ...this.snap, prefs: { ...this.snap.prefs, ...p, updatedAt: now } };
    this.dirty.prefs = true;
    this.changed();
  }

  loadSample(now: number): number {
    const { entries, day } = buildSample(now);
    this.upsertMany(entries, now);
    return day;
  }

  clearSample(now: number): void {
    for (const e of this.entries()) if (e.source === 'sample') this.putEntry({ ...e, deleted: true, updatedAt: now }, e);
    this.changed();
  }
}
