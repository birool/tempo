import { store } from './app';
import { carryForThread, cleanData } from './core/fields';
import { addDaysKey, cleanTask, makeTask, nextInstance, nextOrder, reorder, tasksOn, todayKey, tomorrowKey, type TaskDraft } from './core/tasks';
import { newId } from './core/state';
import type { ParsedCapture } from './core/parse';
import { noteSeen } from './core/persist';
import type { StartInput } from './core/state';
import { rememberedData, type StartSuggestion } from './core/suggest';
import { toCsv, toJson } from './core/export';
import { activeMs, addDays, fmtDuration, fmtTime, startOfDay } from './core/time';
import type { Category, Entry, FieldData, FieldValue, ID, Task } from './core/types';
import { entryName } from './ui/helpers';
import { ui } from './ui/ui-state';

/** Everything the interface can do. Each action changes data through the store and tells the user what happened. */

const clearSamples = () => {
  if (store.hasSamples()) store.clearSample(Date.now());
};

/** Start a timer. If one is running it is stopped at the same instant (a switch). */
export function startTimer(input: StartInput): Entry {
  const t = Date.now();
  const prev = store.running();
  clearSamples();
  const e = store.startEntry(input, t);
  if (prev) {
    const stopped = store.snap.entries[prev.id];
    ui.toast(`Switched from ${entryName(stopped)} · ${fmtDuration(activeMs(stopped, t))}`);
  }
  return e;
}

export function startCategory(cat: Category): void {
  startTimer({ title: '', categoryId: cat.id, data: rememberedData(store.entries(), cat) });
}

export function startFromSuggestion(s: StartSuggestion): void {
  const cat = store.category(s.categoryId);
  startTimer({ title: s.title, categoryId: s.categoryId, tags: s.tags, data: carryForThread(cat, s.data) });
}

/** "Start again" on a past entry: same activity, details that make sense to repeat. */
export function repeatEntry(e: Entry): void {
  startTimer({ title: e.title, categoryId: e.categoryId, tags: e.tags, data: carryForThread(store.category(e.categoryId), e.data) });
  ui.set({ view: 'today' });
}

export function stopTimer(at?: number): void {
  const t = Date.now();
  const e = store.stopRunning(t, at);
  if (!e) return;
  ui.set({ focus: false });
  const task = e.taskId ? store.snap.tasks?.[e.taskId] : undefined;
  const undo = {
    label: 'Undo',
    run: () => {
      if (!store.reopen(e.id, Date.now())) ui.toast('Another timer is running, so this one can’t be reopened.');
    },
  };
  // Finished the work this timer was for? Offer to tick the task off right here.
  const finish = task && !task.deleted && !task.done ? { label: 'Mark done', run: () => completeTask(task.id) } : undefined;
  ui.toast(`Saved ${fmtDuration(activeMs(e, t))} · ${entryName(e)}`, undo, 5000, finish);
}

export function togglePause(): void {
  store.togglePause(Date.now());
}

export function discardTimer(): void {
  const e = store.running();
  if (!e) return;
  const prev = store.removeEntry(e.id, Date.now());
  ui.set({ focus: false });
  if (!prev) return;
  ui.toast('Timer discarded', {
    label: 'Undo',
    run: () => {
      if (store.running()) ui.toast('Another timer is running, so this one can’t be restored.');
      else store.restoreEntry(prev, Date.now());
    },
  });
}

export function deleteEntry(id: ID): void {
  const prev = store.removeEntry(id, Date.now());
  if (!prev) return;
  ui.toast('Entry deleted', { label: 'Undo', run: () => store.restoreEntry(prev, Date.now()) });
}

export function patchRunning(patch: Partial<Entry>): void {
  const e = store.running();
  if (e) store.updateEntry(e.id, patch, Date.now());
}

export function setRunningField(key: string, value: FieldValue): void {
  const e = store.running();
  if (!e) return;
  store.updateEntry(e.id, { data: cleanData({ ...e.data, [key]: value }) }, Date.now());
}

/**
 * Change the running entry's category. Details that the new category also has (like "project") are kept;
 * if none carry over, the new category's remembered details are offered instead.
 */
export function setRunningCategory(name: string): void {
  const e = store.running();
  if (!e) return;
  const t = Date.now();
  const cat = name.trim() ? store.ensureCategory(name, t) : null;
  if ((cat?.id ?? null) === e.categoryId) return;
  const keys = new Set((cat?.fields ?? []).map((f) => f.key));
  const kept: FieldData = {};
  for (const [k, v] of Object.entries(e.data)) if (keys.has(k)) kept[k] = v;
  const data = Object.keys(kept).length ? kept : rememberedData(store.entries(), cat ?? undefined);
  store.updateEntry(e.id, { categoryId: cat ? cat.id : null, data }, t);
}

/** Apply a reviewed natural-language capture: start a timer, or log a finished entry. */
export function runCapture(p: ParsedCapture): void {
  const t = Date.now();
  const cat = store.category(p.categoryId);
  if (p.kind === 'start') {
    startTimer({ title: p.title, categoryId: p.categoryId, tags: p.tags, start: p.start, source: 'capture', data: rememberedData(store.entries(), cat) });
    return;
  }
  clearSamples();
  const e = store.logEntry({ title: p.title, categoryId: p.categoryId, tags: p.tags, start: p.start, end: p.end ?? t, source: 'capture' }, t);
  ui.toast(`Logged ${fmtDuration(activeMs(e, t))} · ${entryName(e)} · ${fmtTime(e.start)}–${fmtTime(e.end ?? t)}`, {
    label: 'Undo',
    run: () => store.removeEntry(e.id, Date.now()),
  });
}

/* ---------- planning ---------- */

const liveTask = (id: ID): Task | undefined => {
  const t = store.snap.tasks?.[id];
  return t && !t.deleted ? t : undefined;
};

/** Where a task goes when it is placed on `day`: the end of that day's open list. */
const lastOrder = (day: string | null, skipId?: ID): number => nextOrder(tasksOn(store.tasks(), day).open.filter((t) => t.id !== skipId));

/** Add a task to a day (or the inbox). Returns it, or null when there is no title to save. */
export function addTask(draft: TaskDraft): Task | null {
  if (!draft.title.trim()) return null;
  const t = Date.now();
  const task = makeTask('task-' + newId(), draft, lastOrder(draft.day ?? null), t);
  return store.saveTask(task, t);
}

/** Save the editor's version of a task. A task that changes day goes to the end of its new day. */
export function saveTaskEdit(task: Task): Task {
  const t = Date.now();
  const prev = store.snap.tasks?.[task.id];
  const moved = prev && prev.day !== task.day;
  const order = !prev || moved ? lastOrder(task.day, task.id) : task.order;
  const clean = cleanTask({ ...task, order });
  // Re-opening a finished task clears its finish time; finishing one stamps it.
  if (!clean.done) delete clean.doneAt;
  else if (!clean.doneAt) clean.doneAt = t;
  return store.saveTask(clean, t);
}

export function deleteTask(id: ID): void {
  const prev = store.removeTask(id, Date.now());
  if (!prev) return;
  ui.toast('Task deleted', { label: 'Undo', run: () => store.saveTask({ ...prev, deleted: false }, Date.now()) });
}

/**
 * Tick a task off, or open it again. Finishing a repeating task brings the next one onto its next day; finishing the
 * task that the running timer is for stops that timer, since the work is over.
 */
export function completeTask(id: ID): void {
  const task = liveTask(id);
  if (!task) return;
  const t = Date.now();
  if (task.done) {
    const stale = task.spawned ? liveTask(task.spawned) : undefined;
    const changes: Task[] = [{ ...task, done: false, doneAt: undefined, spawned: undefined }];
    // Re-opening a repeating task retires the copy that was made for its next turn, if nobody touched it yet.
    if (stale && !stale.done) changes.push({ ...stale, deleted: true });
    store.saveTasks(changes, t);
    return;
  }
  const running = store.running();
  let tracked = '';
  if (running?.taskId === id) {
    const stopped = store.stopRunning(t);
    ui.set({ focus: false });
    if (stopped) tracked = ` · ${fmtDuration(activeMs(stopped, t))} tracked`;
  }
  const finished: Task = { ...task, done: true, doneAt: t, subtasks: task.subtasks.map((s) => ({ ...s, done: true })) };
  const today = todayKey(t);
  const next = nextInstance(finished, 'task-' + newId(), today, 0, t);
  const changes: Task[] = [finished];
  if (next) {
    next.order = lastOrder(next.day);
    finished.spawned = next.id;
    changes.push(next);
  }
  store.saveTasks(changes, t);
  ui.toast(`Done · ${task.title}${tracked}`, {
    label: 'Undo',
    run: () => {
      const now = Date.now();
      const back: Task[] = [{ ...task }];
      if (next) back.push({ ...next, deleted: true });
      store.saveTasks(back, now);
    },
  });
}

export function toggleSubtask(taskId: ID, subId: ID): void {
  const task = liveTask(taskId);
  if (!task) return;
  store.saveTask({ ...task, subtasks: task.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)) }, Date.now());
}

/** Put tasks on `day` (null for the inbox), at the end. A task that slips forward from a past day counts as carried over. */
export function moveTasks(ids: ID[], day: string | null): void {
  const t = Date.now();
  const today = todayKey(t);
  const list = ids.map(liveTask).filter((x): x is Task => !!x);
  if (!list.length) return;
  let order = lastOrder(day);
  const changes = list.map((task) => {
    const slipped = !!task.day && task.day < today && !!day && day >= today;
    return { ...task, day, order: order++, ...(slipped ? { carried: (task.carried ?? 0) + 1 } : {}) };
  });
  store.saveTasks(changes, t);
}

/** Move several tasks at once (the "unfinished from earlier" banner) with one Undo. */
export function carryOver(ids: ID[], day: string | null): void {
  const before = ids.map(liveTask).filter((x): x is Task => !!x).map((x) => ({ ...x }));
  if (!before.length) return;
  moveTasks(ids, day);
  const where = day === null ? 'the inbox' : friendlyDay(day);
  ui.toast(`${before.length === 1 ? '1 task' : `${before.length} tasks`} moved to ${where}`, { label: 'Undo', run: () => store.saveTasks(before, Date.now()) });
}

export function moveTask(id: ID, day: string | null, undo = true): void {
  const task = liveTask(id);
  if (!task || task.day === day) return;
  const before = { ...task };
  moveTasks([id], day);
  if (undo) ui.toast(day === null ? 'Moved to inbox' : `Moved to ${friendlyDay(day)}`, { label: 'Undo', run: () => store.saveTask(before, Date.now()) });
}

function friendlyDay(key: string): string {
  const now = Date.now();
  if (key === todayKey(now)) return 'today';
  if (key === tomorrowKey(now)) return 'tomorrow';
  return new Date(new Date(key + 'T00:00:00').getTime()).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

/** Move a task up or down within the list it is shown in (`list` is that list, in display order). */
export function nudgeTask(list: Task[], id: ID, dir: -1 | 1): void {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || i + dir < 0 || i + dir >= list.length) return;
  const changes = reorder(list, id, i + dir);
  if (changes.length) store.saveTasks(changes, Date.now());
}

/**
 * Put a task at `index` among the open tasks of `day` (null for the inbox), whether it came from that same list or
 * another one. Used by drag and drop. Everything whose position changed is saved in one go.
 */
export function placeTask(id: ID, day: string | null, index: number): void {
  const task = liveTask(id);
  if (!task || task.done) return;
  const t = Date.now();
  const today = todayKey(t);
  const others = tasksOn(store.tasks(), day).open.filter((x) => x.id !== id);
  const slipped = task.day !== day && !!task.day && task.day < today && !!day && day >= today;
  const moved: Task = { ...task, day, ...(slipped ? { carried: (task.carried ?? 0) + 1 } : {}) };
  const at = Math.max(0, Math.min(others.length, index));
  const next = [...others.slice(0, at), moved, ...others.slice(at)];
  const changes = next.flatMap((x, i) => (x !== moved && x.order === i + 1 ? [] : [{ ...x, order: i + 1 }]));
  if (changes.length) store.saveTasks(changes, t);
}

/** Start a timer for a task. Working on it counts as doing it today, so it joins today's plan. */
export function startTask(task: Task): void {
  const t = Date.now();
  const cat = store.category(task.categoryId);
  if (task.day !== todayKey(t)) store.saveTask({ ...task, day: todayKey(t), order: lastOrder(todayKey(t)) }, t);
  startTimer({ title: task.title, categoryId: task.categoryId, tags: task.tags, data: rememberedData(store.entries(), cat), taskId: task.id });
}

export function setPlanHours(hours: number): void {
  const h = Math.max(1, Math.min(16, Math.round(hours * 2) / 2));
  if (h !== store.snap.prefs.planHours) store.setPrefs({ planHours: h }, Date.now());
}

/* ---------- days ---------- */

export function shiftDay(delta: number): void {
  const next = addDays(ui.state.day, delta);
  if (next > startOfDay(Date.now())) return;
  ui.set({ day: next });
}

export const goToday = (): void => ui.set({ day: startOfDay(Date.now()) });

/** Step the Plan screen's day. It never goes before today: the past is for looking back, not planning. */
export function shiftPlanDay(delta: number): void {
  const next = addDaysKey(ui.state.planDay, delta);
  if (next < todayKey(Date.now())) return;
  ui.set({ planDay: next });
}

export const planTomorrow = (): void => ui.set({ view: 'plan', planDay: tomorrowKey(Date.now()) });

/* ---------- forgotten timers ---------- */

export function awayKeep(): void {
  noteSeen();
  store.setAway(null);
}

export function awayAsBreak(): void {
  const e = store.running();
  const a = store.away;
  if (!e || !a) return;
  const from = Math.max(a.from, e.start);
  store.updateEntry(e.id, { pauses: [...e.pauses, { start: from, end: a.to }] }, Date.now());
  noteSeen();
  store.setAway(null);
  ui.toast(`Counted ${fmtDuration(a.to - from)} as a break`);
}

export function awayStop(): void {
  const a = store.away;
  stopTimer(a ? a.from : undefined);
}

/* ---------- export ---------- */

interface Downloads {
  save(req: { filename: string; data: string }): Promise<unknown>;
}

/** Offer a generated text file to save. Returns false when this view cannot save files. */
export async function saveTextFile(filename: string, data: string, done = 'Saved'): Promise<boolean> {
  let dl: Downloads | null = null;
  try {
    dl = ((await window.claude?.use('downloads')) as Downloads | null | undefined) ?? null;
  } catch {
    dl = null;
  }
  if (!dl) {
    ui.toast('Saving files isn’t available in this view.');
    return false;
  }
  try {
    await dl.save({ filename, data });
    ui.toast(done);
    return true;
  } catch (err) {
    if ((err as { code?: string })?.code !== 'declined') ui.toast('The file couldn’t be saved. Try again in a moment.');
    return false;
  }
}

/** Copy text to the clipboard, falling back to a message when the viewer refuses. */
export async function copyText(text: string, done = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast(done);
  } catch {
    ui.toast('Copying isn’t available here. Use Save instead.');
  }
}

export async function exportData(kind: 'csv' | 'json'): Promise<void> {
  if (!store.entries().some((e) => e.source !== 'sample')) {
    ui.toast('There is nothing to export yet.');
    return;
  }
  let dl: Downloads | null = null;
  try {
    dl = ((await window.claude?.use('downloads')) as Downloads | null | undefined) ?? null;
  } catch {
    dl = null;
  }
  if (!dl) {
    ui.toast('Saving files isn’t available in this view.');
    return;
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const data = kind === 'csv' ? `﻿${toCsv(store.snap, Date.now())}` : toJson(store.snap);
  try {
    await dl.save({ filename: `tempo-${stamp}.${kind}`, data });
    ui.toast('Export saved');
  } catch (err) {
    if ((err as { code?: string })?.code === 'declined') return;
    ui.toast('The export couldn’t be saved. Try again in a moment.');
  }
}
