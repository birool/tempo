import { locale, t, tn } from './i18n';
import { store } from './app';
import type { RoutinePlan } from './core/routine';
import { snooze } from './ui/quiet';
import { cleanCtx, openSecondary, secondaryProblem } from './core/layers';
import { catchUpPlan, suspiciousOnSwitch, type CatchUpState } from './core/catchup';
import { carryForThread, cleanData, resolveFields } from './core/fields';
import { addDaysKey, cleanTask, makeTask, nextInstance, nextOrder, reorder, tasksOn, todayKey, tomorrowKey, type TaskDraft } from './core/tasks';
import { newId } from './core/state';
import { cleanProject, makeProject, matchProject } from './core/projects';
import type { ParsedCapture } from './core/parse';
import { noteSeen } from './core/persist';
import type { StartInput } from './core/state';
import { rememberedData, type StartSuggestion } from './core/suggest';
import { toBackup, type ImportPlan } from './core/backup';
import type { VoiceIntent } from './core/voice';
import { toCsv } from './core/export';
import { noteBackup } from './ui/quiet';
import { activeMs, addDays, isPaused, fmtDuration, fmtTime, MIN, startOfDay } from './core/time';
import { entryFromProposal, type Proposed } from './core/reconstruct';
import { makeInboxItem, partWindow, type DayPart } from './core/inbox';
import { parseCapture } from './core/parse';
import { mergeEntries, splitEntry, type EditResult } from './core/timeline-edit';
import { markCorrected } from './core/provenance';
import type { Gap } from './core/types';
import type { Category, Entry, FieldData, FieldValue, ID, Project, ProjectStatus, Secondary, Task } from './core/types';
import { activityFromSuggestion, tidyActivity, type ActivitySuggestion } from './core/activities';
import { clockText } from './core/dayboundary';
import { entryName } from './ui/helpers';
import { ui } from './ui/ui-state';

/** Everything the interface can do. Each action changes data through the store and tells the user what happened. */

const clearSamples = () => {
  if (store.hasSamples()) store.clearSample(Date.now());
};

/** Remove the sample day and come back to today, since the sample lives on a past day. */
export function clearSampleDay(): void {
  store.clearSample(Date.now());
  ui.set({ day: startOfDay(Date.now()) });
}

/** Start a timer. If one is running it is stopped at the same instant (a switch). */
export function startTimer(input: StartInput): Entry {
  const tsk = Date.now();
  const prev = store.running();
  clearSamples();
  const e = store.startEntry(input, tsk);
  if (prev) {
    const stopped = store.snap.entries[prev.id];
    ui.toast(t('Switched from {entryName} · {fmtDuration}', { entryName: entryName(stopped), fmtDuration: fmtDuration(activeMs(stopped, tsk)) }));
  }
  return e;
}

export function startCategory(cat: Category): void {
  startTimer({ title: '', categoryId: cat.id, data: rememberedData(store.entries(), cat) });
}

/**
 * Switch to (or start) an activity. `agoMs` is for "I actually switched a while back": the new one starts then and the
 * one before it ends then. Both are the user's best recollection, so the new entry is marked estimated and the
 * earlier one as corrected.
 */
/* ---------- context and secondary activity ---------- */

/**
 * Where you are. Switching activity keeps it automatically. Changing it while something runs does not stop that
 * activity: the entry is cut at this moment and carries on as the next one, so the timeline stays continuous.
 * (Changed in the first minutes of an entry, or while paused, the label simply goes on the entry.)
 */
export function changeContext(name: string | null): void {
  const e = store.running();
  if (!e) return;
  const next = name ? cleanCtx(name) || null : null;
  if ((e.ctx ?? null) === next) return;
  const tsk = Date.now();
  if (tsk - e.start < 2 * MIN || isPaused(e)) {
    store.updateEntry(e.id, { ctx: next ?? undefined }, tsk);
    return;
  }
  const n = store.startEntry({ title: e.title, categoryId: e.categoryId, tags: e.tags, data: e.data, note: e.note, ...(e.taskId ? { taskId: e.taskId } : {}), ...(e.projectId ? { projectId: e.projectId } : {}), ctx: next }, tsk);
  ui.toast(next ? t('Now at {next}. {name} carries on.', { next, name: entryName(e) }) : t('Left {ctx}. {name} carries on.', { ctx: e.ctx, name: entryName(e) }), {
    label: t('Undo'),
    run: () => {
      const now = Date.now();
      store.removeEntry(n.id, now);
      store.reopen(e.id, now);
    },
  }, 6000);
}

/** Also doing something else (one at a time). The main activity keeps running and keeps its own time. */
export function startSecondary(what: { title: string; categoryId: ID | null; taskId?: ID }): void {
  const e = store.running();
  if (!e) return;
  const tsk = Date.now();
  const list = (e.secondary ?? []).map((s) => (s.end === null ? { ...s, end: Math.max(tsk, s.start + 1) } : s));
  list.push({ id: newId(), title: what.title.trim(), categoryId: what.categoryId, ...(what.taskId ? { taskId: what.taskId } : {}), start: tsk, end: null });
  store.updateEntry(e.id, { secondary: list }, tsk);
}

export function stopSecondary(): void {
  const e = store.running();
  const open = e && openSecondary(e);
  if (!e || !open) return;
  const tsk = Date.now();
  store.updateEntry(e.id, { secondary: (e.secondary ?? []).map((s) => (s.id === open.id ? { ...s, end: Math.max(tsk, s.start + 1) } : s)) }, tsk);
}

/** Make the secondary activity the main one from now on: the main one ends here. */
export function promoteSecondary(): void {
  const e = store.running();
  const open = e && openSecondary(e);
  if (!e || !open) return;
  stopSecondary();
  startTimer({ title: open.title, categoryId: open.categoryId, ...(open.taskId ? { taskId: open.taskId } : {}) });
}

/** Retrospective edit of one entry's secondary list (add, change, remove). Returns a problem to show, or null when saved. */
export function setSecondary(entryId: ID, list: Secondary[]): string | null {
  const e = store.snap.entries[entryId];
  if (!e) return t('That entry is gone.');
  const tsk = Date.now();
  const bad = secondaryProblem(e, list, tsk);
  if (bad) return bad;
  store.updateEntry(entryId, { secondary: list.length ? list : undefined }, tsk);
  return null;
}

/** Change the context label of several entries at once (a whole context session), or of one. */
export function setContextOf(ids: ID[], name: string | null): void {
  const tsk = Date.now();
  const next = name ? cleanCtx(name) || undefined : undefined;
  const before = ids.map((id) => store.snap.entries[id]).filter(Boolean) as Entry[];
  before.forEach((e) => store.updateEntry(e.id, { ctx: next }, tsk));
  if (before.length > 1) ui.toast(next ? t('Context set to {next} for {count} entries', { next, count: before.length }) : t('Context removed'), { label: t('Undo'), run: () => before.forEach((e) => store.updateEntry(e.id, { ctx: e.ctx }, Date.now())) }, 6000);
}

/* ---------- catching up after a forgotten timer ---------- */

/** Timers whose "did you just finish this?" question was answered "yes", so it is not asked twice. */
const finishedNow = new Set<ID>();

/**
 * About to start something while another timer runs: if that one has run far past what it usually takes, open the
 * catch-up sheet instead of silently ending it now. Returns true when the sheet took over. A normal switch is untouched.
 */
export function catchUpGuard(input: StartInput): boolean {
  const prev = store.running();
  if (!prev || finishedNow.has(prev.id)) return false;
  if (!suspiciousOnSwitch(store.entries(), prev, store.categories(), Date.now())) return false;
  ui.openCatchUp(prev.id, input);
  return true;
}

/** "I just finished it now": switch the normal way, and don't ask about this timer again. */
export function finishAndSwitch(id: ID, pending: StartInput | null): void {
  finishedNow.add(id);
  ui.set({ catchUp: null });
  if (pending) startTimer(pending);
  else stopTimer();
}

/**
 * Catching up happens inline and is applied as you go. The first thing you tap (a length, a chip, "Looks right") ends
 * the forgotten timer where you said, and every later tap updates the same entries in place, so there is no Save
 * step and no tombstone churn. Nothing is written before that first tap. Unclassified time stays unrecorded. One
 * Undo (the card's, or the toast's) puts everything back, including the pending start.
 */
interface CatchSession { before: Entry; made: Map<string, ID>; started?: ID }
let catchSession: CatchSession | null = null;

export function catchUpApplied(entryId: string): boolean {
  return !!catchSession && catchSession.before.id === entryId;
}

export function applyCatchUp(st: CatchUpState, pending: StartInput | null, ctx: string | null = null): boolean {
  const tsk = Date.now();
  const plan = catchUpPlan(st);
  let ss = catchSession && catchSession.before.id === st.origin.id ? catchSession : null;
  if (!ss) {
    const cur = store.snap.entries[st.origin.id];
    if (!cur || cur.end !== null) {
      ui.set({ catchUp: null });
      ui.toast(t('That timer has already been stopped, so nothing was changed.'));
      return false;
    }
    clearSamples();
    ss = catchSession = { before: { ...cur }, made: new Map() };
    store.stopRunning(tsk, plan.stopAt);
    ui.toast(t('Caught up: {entryName} ended {fmtTime}', { entryName: entryName(cur), fmtTime: fmtTime(plan.stopAt) }), { label: t('Undo'), run: undoCatchUp }, 10000);
  }
  store.updateEntry(st.origin.id, { end: plan.stopAt, corrected: tsk, certainty: plan.originEstimated ? 'estimated' : ss.before.certainty, ctx: ctx ?? ss.before.ctx }, tsk);
  const keep = new Set<string>();
  for (const c of plan.create) {
    keep.add(c.id);
    const existing = ss.made.get(c.id);
    const certainty = c.estimated ? ('estimated' as const) : undefined;
    const secondary = c.also ? [{ id: `${c.id}-also`, title: c.also, categoryId: null, start: c.start, end: c.end }] : undefined;
    if (existing) store.updateEntry(existing, { start: c.start, end: c.running ? null : c.end, title: c.title, categoryId: c.categoryId, certainty, ctx: ctx ?? undefined, secondary }, tsk);
    else if (c.running) {
      // The last thing is still going on: it becomes the current timer, started when it really began.
      const e = startTimer({ title: c.title, categoryId: c.categoryId, data: {}, start: c.start, ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), ...(ctx ? { ctx } : {}) });
      if (c.estimated || c.also) store.updateEntry(e.id, { ...(c.estimated ? { certainty: 'estimated' as const } : {}), ...(c.also ? { secondary: [{ id: `${c.id}-also`, title: c.also, categoryId: null, start: c.start, end: tsk }] } : {}) }, tsk);
      snooze(e.id, tsk + 90 * 60_000); // it was started in the past on purpose: don't ask "still going?" about it
      ss.made.set(c.id, e.id);
    } else {
      const e = store.logEntry({ title: c.title, categoryId: c.categoryId, data: {}, ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), start: c.start, end: c.end, source: 'gap' }, tsk);
      if (c.estimated || ctx || c.also) store.updateEntry(e.id, { ...(c.estimated ? { certainty: 'estimated' as const } : {}), ...(ctx ? { ctx } : {}), ...(c.also ? { secondary: [{ id: `${c.id}-also`, title: c.also, categoryId: null, start: c.start, end: c.end }] } : {}) }, tsk);
      ss.made.set(c.id, e.id);
    }
  }
  for (const [item, id] of [...ss.made]) {
    if (!keep.has(item)) {
      store.removeEntry(id, tsk);
      ss.made.delete(item);
    }
  }
  if (pending && !ss.started) ss.started = startTimer({ ...pending, start: pending.start ?? tsk, ...(ctx ? { ctx } : {}) })?.id;
  return true;
}

/** Put everything back as it was before the first tap: new entries removed, started timer removed, the old timer running again. The card stays open. */
export function undoCatchUp(): void {
  const ss = catchSession;
  if (!ss) return;
  catchSession = null;
  const now = Date.now();
  snooze(ss.before.id, now + 90 * 60_000);
  if (ss.started) store.removeEntry(ss.started, now);
  ss.made.forEach((id) => store.removeEntry(id, now));
  if (store.reopen(ss.before.id, now)) {
    store.updateEntry(ss.before.id, { pauses: ss.before.pauses, corrected: ss.before.corrected, certainty: ss.before.certainty }, now);
    // Stay where you were: the card remains open with what you had chosen, so a different answer is one tap away.
    const cur = ui.state.catchUp;
    ui.set({ catchUp: cur ? { ...cur } : null });
  } else {
    ui.toast(t('Another timer is running, so the old one can’t be reopened.'));
    ui.set({ catchUp: null });
  }
}

/** "Resume": the forgotten timer was still going after all. Everything is put back and the card closes. */
export function resumeTimer(): void {
  undoCatchUp();
  closeCatchUp();
}

/** Close the inline card; what has been applied stays. */
export function closeCatchUp(): void {
  catchSession = null;
  ui.set({ catchUp: null });
}

export function startFromSuggestion(s: StartSuggestion, agoMs = 0): void {
  const cat = store.category(s.categoryId);
  const tsk = Date.now();
  const prev = store.running();
  // Backdating never reaches into the previous entry: it stops a minute after that one began or ended.
  const lastEnd = prev ? 0 : store.entries().reduce((m, x) => (x.end !== null && (x.end as number) <= tsk && (x.end as number) > m ? (x.end as number) : m), 0);
  const room = prev ? tsk - prev.start - MIN : lastEnd ? tsk - lastEnd : agoMs;
  const back = agoMs >= MIN && room >= MIN ? Math.min(agoMs, room) : 0;
  const input: StartInput = { title: s.title, categoryId: s.categoryId, tags: s.tags, data: carryForThread(cat, s.data), ...(s.projectId ? { projectId: s.projectId } : {}), ...(back > 0 ? { start: tsk - back } : {}) };
  // Someone who says when they switched has already said what they mean; otherwise a clearly overrun timer gets a question first.
  if (back === 0 && catchUpGuard(input)) return;
  const e = startTimer(input);
  if (back > 0) {
    store.updateEntry(e.id, { certainty: 'estimated' }, tsk);
    if (prev && prev.source === 'timer') store.updateEntry(prev.id, { corrected: tsk }, tsk);
  }
}

/** "Start again" on a past entry: same activity, details that make sense to repeat. */
export function repeatEntry(e: Entry): void {
  const input: StartInput = { title: e.title, categoryId: e.categoryId, tags: e.tags, data: carryForThread(store.category(e.categoryId), e.data) };
  if (catchUpGuard(input)) return;
  startTimer(input);
  ui.set({ view: 'today' });
}

export function stopTimer(at?: number): void {
  const tsk = Date.now();
  const e = store.stopRunning(tsk, at);
  if (!e) return;
  ui.set({ focus: false });
  const task = e.taskId ? store.snap.tasks?.[e.taskId] : undefined;
  const undo = {
    label: t('Undo'),
    run: () => {
      if (!store.reopen(e.id, Date.now())) ui.toast(t('Another timer is running, so this one can’t be reopened.'));
    },
  };
  // Finished the work this timer was for? Offer to tick the task off right here.
  const finish = task && !task.deleted && !task.done ? { label: t('Mark done'), run: () => completeTask(task.id) } : undefined;
  ui.toast(t('Saved {fmtDuration} · {entryName}', { fmtDuration: fmtDuration(activeMs(e, tsk)), entryName: entryName(e) }), undo, 5000, finish);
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
  ui.toast(t('Timer discarded'), {
    label: t('Undo'),
    run: () => {
      if (store.running()) ui.toast(t('Another timer is running, so this one can’t be restored.'));
      else store.restoreEntry(prev, Date.now());
    },
  });
}

/** Save a drag or resize from the timeline as one undoable step, and say what moved. */
export function applyTimelineEdit(r: EditResult, verb: 'Moved' | 'Resized'): void {
  if (!r.changed.length) return;
  const tsk = Date.now();
  const before = r.changed.map((c) => store.snap.entries[c.id]).filter((x): x is Entry => !!x);
  const changed = r.changed.map((c) => markCorrected(store.snap.entries[c.id], c, tsk));
  store.upsertMany(changed, tsk);
  const [main, other] = changed;
  const range = `${fmtTime(main.start)}–${main.end ? fmtTime(main.end) : t('now')}`;
  const msg = other
    ? t('{a} and {b} now meet at {time}', { a: entryName(main), b: entryName(other), time: fmtTime(other.start === main.end ? other.start : (main.start === other.end ? main.start : other.start)) })
    : `${verb === 'Moved' ? t('Moved') : t('Resized')} ${entryName(main)} · ${range}${main.end ? ` · ${fmtDuration(activeMs(main, tsk))}` : ''}`;
  ui.toast(msg, { label: t('Undo'), run: () => store.upsertMany(before, Date.now()) });
}

/** Split an entry in two at a time. */
export function splitEntryAt(id: ID, at: number): boolean {
  const tsk = Date.now();
  const e = store.snap.entries[id];
  if (!e) return false;
  const parts = splitEntry(e, at, newId(), tsk);
  if (!parts) return false;
  const first = markCorrected(e, parts[0], tsk);
  const second = e.source === 'timer' ? { ...parts[1], corrected: tsk } : parts[1];
  store.upsertMany([first, second], tsk);
  ui.toast(t('Split {entryName} at {fmtTime}', { entryName: entryName(e), fmtTime: fmtTime(at) }), {
    label: t('Undo'),
    run: () => {
      store.removeEntry(second.id, Date.now());
      store.upsertMany([e], Date.now());
    },
  });
  return true;
}

/** Combine two touching entries; the first one's details win. */
export function mergeEntryPair(aId: ID, bId: ID): boolean {
  const tsk = Date.now();
  const a = store.snap.entries[aId];
  const b = store.snap.entries[bId];
  if (!a || !b) return false;
  const merged = mergeEntries(a, b, tsk);
  if (!merged) return false;
  const m = markCorrected(a, merged, tsk);
  store.upsertMany([m], tsk);
  store.removeEntry(b.id, tsk);
  ui.toast(t('Combined {entryName} and {entryName2} · {fmtDuration}', { entryName: entryName(a), entryName2: entryName(b), fmtDuration: fmtDuration(activeMs(m, tsk)) }), {
    label: t('Undo'),
    run: () => {
      store.upsertMany([a], Date.now());
      store.restoreEntry(b, Date.now());
    },
  });
  return true;
}

/** Save a reviewed reconstruction as one undoable step. Estimated unless the person said they are sure of the times. */
export function saveReconstruction(rows: { p: Proposed; sure: boolean }[]): void {
  const tsk = Date.now();
  const list = rows.filter((r) => r.p.title.trim() && r.p.end > r.p.start);
  if (!list.length) return;
  clearSamples();
  const entries = list.map((r) => entryFromProposal({ ...r.p, title: r.p.title.trim() }, newId(), tsk, r.sure));
  store.upsertMany(entries, tsk);
  ui.toast(tn(entries.length, 'Added {n} entry to your day', 'Added {n} entries to your day'), {
    label: t('Undo'),
    run: () => { for (const e of entries) store.removeEntry(e.id, Date.now()); },
  });
}

/* ---------- capture inbox ---------- */

/** Save a note to place later. Only the words, a category and tags are read from the text: never a time. */
export function captureToInbox(text: string, part: DayPart = 'earlier', day = ui.state.day): Entry | null {
  const tsk = Date.now();
  const p = parseCapture(text, store.categories(), tsk);
  const title = (p.title || text).trim();
  if (!title) return null;
  clearSamples();
  const item = makeInboxItem(newId(), { title, categoryId: p.categoryId, tags: p.tags }, partWindow(part, day, tsk, store.snap.prefs), tsk);
  store.upsertMany([item], tsk);
  ui.toast(t('Saved to your inbox · {title}', { title }), { label: t('Undo'), run: () => store.removeEntry(item.id, Date.now()) });
  return item;
}

/**
 * Start placing an inbox item in an unrecorded period. A gap says where, not how long, so the item opens in the editor on
 * the first half hour of it for the user to adjust. Nothing is saved to the day until they confirm.
 */
export function placeInboxItem(id: ID, gap: Gap): void {
  const tsk = Date.now();
  if (!store.snap.entries[id]) return;
  store.updateEntry(id, { start: gap.start, end: Math.min(gap.end, gap.start + 30 * MIN) }, tsk);
  ui.openEntry({ id });
}

/** Record a best guess for an unrecorded period. It is marked estimated, so the day never passes it off as tracked. */
export function fillGap(gap: Gap, what: { title: string; categoryId: ID | null; data?: FieldData }): void {
  const tsk = Date.now();
  clearSamples();
  const e = store.logEntry({ title: what.title, categoryId: what.categoryId, data: what.data ?? {}, start: gap.start, end: gap.end, source: 'gap' }, tsk);
  store.updateEntry(e.id, { certainty: 'estimated' }, tsk);
  ui.toast(t('Added {fmtDuration} · {entryName} (estimated)', { fmtDuration: fmtDuration(gap.end - gap.start), entryName: entryName(e) }), { label: t('Undo'), run: () => store.removeEntry(e.id, Date.now()) });
}

/** Lay an earlier stretch of time onto a gap in one go. Everything is saved as an estimate, and one Undo removes it all. */
export function applyRoutine(plan: RoutinePlan): void {
  const tsk = Date.now();
  clearSamples();
  const ids = plan.items.map((it) => {
    const e = store.logEntry({ title: it.title, categoryId: it.categoryId, data: carryForThread(store.category(it.categoryId), it.data), ...(it.projectId ? { projectId: it.projectId } : {}), start: it.start, end: it.end, source: 'gap' }, tsk);
    store.updateEntry(e.id, { certainty: 'estimated' }, tsk);
    return e.id;
  });
  ui.toast(tn(plan.items.length, 'Repeated {label}: {n} entry (estimated)', 'Repeated {label}: {n} entries (estimated)', { label: plan.label }), { label: t('Undo'), run: () => ids.forEach((id) => store.removeEntry(id, Date.now())) });
}

export function restGap(gap: Gap): void {
  const cat = store.ensureCategory('Rest', Date.now());
  fillGap(gap, { title: t('Rest'), categoryId: cat.id });
}

/**
 * End a timer that was left running, at a time the user chose. `estimated` is true when the time came from a
 * suggestion rather than being typed in. Always undoable; offers to reconstruct what happened afterwards.
 */
export function endForgotten(id: ID, at: number, estimated: boolean): void {
  const tsk = Date.now();
  const cur = store.snap.entries[id];
  if (!cur || cur.end !== null) return;
  const stopped = store.stopRunning(tsk, at);
  if (!stopped) return;
  const done = store.updateEntry(id, { corrected: tsk, ...(estimated ? { certainty: 'estimated' as const } : {}) }, tsk) ?? stopped;
  ui.toast(t('Ended {entryName} at {fmtTime} · {fmtDuration}', { entryName: entryName(done), fmtTime: fmtTime(done.end as number), fmtDuration: fmtDuration(activeMs(done, tsk)) }), {
    label: t('Undo'),
    run: () => {
      if (store.reopen(id, Date.now())) store.updateEntry(id, { corrected: cur.corrected, certainty: cur.certainty }, Date.now());
      else ui.toast(t('Another timer is running, so this one can’t be reopened.'));
    },
  }, 9000, { label: t('What happened after?'), run: () => ui.openNew({ start: done.end as number, end: Date.now(), gap: true }) });
}

export function deleteEntry(id: ID): void {
  const prev = store.removeEntry(id, Date.now());
  if (!prev) return;
  ui.toast(t('Entry deleted'), { label: t('Undo'), run: () => store.restoreEntry(prev, Date.now()) });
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
  const tsk = Date.now();
  const cat = name.trim() ? store.ensureCategory(name, tsk) : null;
  if ((cat?.id ?? null) === e.categoryId) return;
  const keys = new Set(resolveFields(cat ?? undefined, e.taskId ? store.snap.tasks?.[e.taskId] : undefined).map((f) => f.key));
  const kept: FieldData = {};
  for (const [k, v] of Object.entries(e.data)) if (keys.has(k)) kept[k] = v;
  const data = Object.keys(kept).length ? kept : rememberedData(store.entries(), cat ?? undefined);
  store.updateEntry(e.id, { categoryId: cat ? cat.id : null, data }, tsk);
}

/** Apply a reviewed natural-language capture: start a timer, or log a finished entry. */
export function runCapture(p: ParsedCapture, projectId?: ID): void {
  const tsk = Date.now();
  const cat = store.category(p.categoryId);
  if (p.kind === 'start') {
    startTimer({ title: p.title, categoryId: p.categoryId, tags: p.tags, start: p.start, source: 'capture', data: rememberedData(store.entries(), cat), ...(projectId ? { projectId } : {}) });
    return;
  }
  clearSamples();
  const e = store.logEntry({ title: p.title, categoryId: p.categoryId, tags: p.tags, start: p.start, end: p.end ?? tsk, source: 'capture', ...(projectId ? { projectId } : {}) }, tsk);
  ui.toast(t('Logged {fmtDuration} · {entryName} · {fmtTime}–{fmtTime2}', { fmtDuration: fmtDuration(activeMs(e, tsk)), entryName: entryName(e), fmtTime: fmtTime(e.start), fmtTime2: fmtTime(e.end ?? tsk) }), {
    label: t('Undo'),
    run: () => store.removeEntry(e.id, Date.now()),
  });
}

/* ---------- planning ---------- */

const liveTask = (id: ID): Task | undefined => {
  const tsk = store.snap.tasks?.[id];
  return tsk && !tsk.deleted ? tsk : undefined;
};

/** Where a task goes when it is placed on `day`: the end of that day's open list. */
const lastOrder = (day: string | null, skipId?: ID): number => nextOrder(tasksOn(store.tasks(), day).open.filter((tsk) => tsk.id !== skipId));

/** Add a task to a day (or the inbox). Returns it, or null when there is no title to save. */
export function addTask(draft: TaskDraft & { newProject?: string }): Task | null {
  if (!draft.title.trim()) return null;
  const tsk = Date.now();
  // "+Some name" with no such project yet: create it on the spot, so a task never needs a detour.
  const projectId = draft.projectId ?? (draft.newProject ? ensureProject(draft.newProject).id : null);
  const task = makeTask('task-' + newId(), { ...draft, projectId }, lastOrder(draft.day ?? null), tsk);
  return store.saveTask(task, tsk);
}

/** Save the editor's version of a task. A task that changes day goes to the end of its new day. */
export function saveTaskEdit(task: Task): Task {
  const tsk = Date.now();
  const prev = store.snap.tasks?.[task.id];
  const moved = prev && prev.day !== task.day;
  const order = !prev || moved ? lastOrder(task.day, task.id) : task.order;
  const clean = cleanTask({ ...task, order });
  // Re-opening a finished task clears its finish time; finishing one stamps it.
  if (!clean.done) delete clean.doneAt;
  else if (!clean.doneAt) clean.doneAt = tsk;
  return store.saveTask(clean, tsk);
}

export function deleteTask(id: ID): void {
  const prev = store.removeTask(id, Date.now());
  if (!prev) return;
  ui.toast(t('Task deleted'), { label: t('Undo'), run: () => store.saveTask({ ...prev, deleted: false }, Date.now()) });
}

/**
 * Tick a task off, or open it again. Finishing a repeating task brings the next one onto its next day; finishing the
 * task that the running timer is for stops that timer, since the work is over.
 */
export function completeTask(id: ID): void {
  const task = liveTask(id);
  if (!task) return;
  const tsk = Date.now();
  if (task.done) {
    const stale = task.spawned ? liveTask(task.spawned) : undefined;
    const changes: Task[] = [{ ...task, done: false, doneAt: undefined, spawned: undefined }];
    // Re-opening a repeating task retires the copy that was made for its next turn, if nobody touched it yet.
    if (stale && !stale.done) changes.push({ ...stale, deleted: true });
    store.saveTasks(changes, tsk);
    return;
  }
  const running = store.running();
  let tracked = '';
  if (running?.taskId === id) {
    const stopped = store.stopRunning(tsk);
    ui.set({ focus: false });
    if (stopped) tracked = t(' · {time} tracked', { time: fmtDuration(activeMs(stopped, tsk)) });
  }
  const finished: Task = { ...task, done: true, doneAt: tsk, subtasks: task.subtasks.map((s) => ({ ...s, done: true })) };
  const today = todayKey(tsk);
  const next = nextInstance(finished, 'task-' + newId(), today, 0, tsk);
  const changes: Task[] = [finished];
  if (next) {
    next.order = lastOrder(next.day);
    finished.spawned = next.id;
    changes.push(next);
  }
  store.saveTasks(changes, tsk);
  ui.toast(t('Done · {title}{tracked}', { title: task.title, tracked }), {
    label: t('Undo'),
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
  const tsk = Date.now();
  const today = todayKey(tsk);
  const list = ids.map(liveTask).filter((x): x is Task => !!x);
  if (!list.length) return;
  let order = lastOrder(day);
  const changes = list.map((task) => {
    const slipped = !!task.day && task.day < today && !!day && day >= today;
    return { ...task, day, order: order++, ...(slipped ? { carried: (task.carried ?? 0) + 1 } : {}) };
  });
  store.saveTasks(changes, tsk);
}

/** Move several tasks at once (the "unfinished from earlier" banner) with one Undo. */
export function carryOver(ids: ID[], day: string | null): void {
  const before = ids.map(liveTask).filter((x): x is Task => !!x).map((x) => ({ ...x }));
  if (!before.length) return;
  moveTasks(ids, day);
  const where = day === null ? t('the inbox') : friendlyDay(day);
  ui.toast(tn(before.length, '{n} task moved to {where}', '{n} tasks moved to {where}', { where }), { label: t('Undo'), run: () => store.saveTasks(before, Date.now()) });
}

export function moveTask(id: ID, day: string | null, undo = true): void {
  const task = liveTask(id);
  if (!task || task.day === day) return;
  const before = { ...task };
  moveTasks([id], day);
  if (undo) ui.toast(day === null ? t('Moved to inbox') : t('Moved to {day}', { day: friendlyDay(day) }), { label: t('Undo'), run: () => store.saveTask(before, Date.now()) });
}

function friendlyDay(key: string): string {
  const now = Date.now();
  if (key === todayKey(now)) return 'today';
  if (key === tomorrowKey(now)) return 'tomorrow';
  return new Date(new Date(key + 'T00:00:00').getTime()).toLocaleDateString(locale(), { weekday: 'long', month: 'short', day: 'numeric' });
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
  const tsk = Date.now();
  const today = todayKey(tsk);
  const others = tasksOn(store.tasks(), day).open.filter((x) => x.id !== id);
  const slipped = task.day !== day && !!task.day && task.day < today && !!day && day >= today;
  const moved: Task = { ...task, day, ...(slipped ? { carried: (task.carried ?? 0) + 1 } : {}) };
  const at = Math.max(0, Math.min(others.length, index));
  const next = [...others.slice(0, at), moved, ...others.slice(at)];
  const changes = next.flatMap((x, i) => (x !== moved && x.order === i + 1 ? [] : [{ ...x, order: i + 1 }]));
  if (changes.length) store.saveTasks(changes, tsk);
}

/** Start a timer for a task. Working on it counts as doing it today, so it joins today's plan. */
export function startTask(task: Task): void {
  const tsk = Date.now();
  const cat = store.category(task.categoryId);
  if (task.day !== todayKey(tsk)) store.saveTask({ ...task, day: todayKey(tsk), order: lastOrder(todayKey(tsk)) }, tsk);
  const input: StartInput = { title: task.title, categoryId: task.categoryId, tags: task.tags, data: rememberedData(store.entries(), cat, resolveFields(cat, task)), taskId: task.id, ...(task.projectId ? { projectId: task.projectId } : {}) };
  if (catchUpGuard(input)) return;
  startTimer(input);
}

export function setPlanHours(hours: number): void {
  const h = Math.max(1, Math.min(16, Math.round(hours * 2) / 2));
  if (h !== store.snap.prefs.planHours) store.setPrefs({ planHours: h }, Date.now());
}

/* ---------- projects ---------- */

/** The project with this name, created if it does not exist. The name is all it needs. */
export function ensureProject(name: string, extra: Partial<Project> = {}): Project {
  const tsk = Date.now();
  const hit = matchProject(name, store.projects());
  if (hit && hit.name.toLowerCase() === name.trim().toLowerCase()) return hit;
  const order = store.projects().reduce((n, p) => Math.max(n, p.order), 0) + 1;
  return store.saveProject(makeProject('proj-' + newId(), name, order, tsk, extra), tsk);
}

export function addProject(name: string, extra: Partial<Project> = {}): Project | null {
  if (!name.trim()) return null;
  return ensureProject(name, extra);
}

/** Save the editor's version. Finishing a project stamps the day; reopening one clears it. */
export function saveProjectEdit(p: Project): Project {
  const tsk = Date.now();
  const prev = store.snap.projects?.[p.id];
  const doneAt = p.status === 'done' ? (prev?.status === 'done' ? prev.doneAt ?? tsk : tsk) : undefined;
  const { doneAt: _drop, ...rest } = p;
  void _drop;
  return store.saveProject(cleanProject({ ...rest, ...(doneAt ? { doneAt } : {}) }), tsk);
}

export function setProjectStatus(id: ID, status: ProjectStatus): void {
  const p = store.project(id);
  if (!p || p.status === status) return;
  const before = { ...p };
  saveProjectEdit({ ...p, status });
  ui.toast(status === 'done' ? t('{name} marked done', { name: p.name }) : status === 'paused' ? t('{name} paused', { name: p.name }) : t('{name} is active again', { name: p.name }), {
    label: t('Undo'),
    run: () => store.saveProject(before, Date.now()),
  });
}

/** Remove a project. Its tasks and time stay where they are; they just stop belonging to it. */
export function deleteProject(id: ID): void {
  const p = store.project(id);
  if (!p) return;
  const tsk = Date.now();
  store.saveProject({ ...p, deleted: true }, tsk);
  if (ui.state.projectOpen === id) ui.set({ projectOpen: null });
  ui.toast(t('Deleted {name}', { name: p.name }), { label: t('Undo'), run: () => store.saveProject({ ...p, deleted: false }, Date.now()) });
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
  ui.toast(t('Counted {fmtDuration} as a break', { fmtDuration: fmtDuration(a.to - from) }));
}

export function awayStop(): void {
  const a = store.away;
  stopTimer(a ? a.from : undefined);
}

/* ---------- export ---------- */

interface Downloads {
  save(req: { filename: string; data: string }): Promise<unknown>;
}

/**
 * Save a generated text file. Inside a viewer that offers a save dialog it uses that; everywhere else (the deployed app,
 * a local file) it is an ordinary browser download. Returns false only when neither could start.
 */
export async function saveTextFile(filename: string, data: string, done = t('Saved'), mime = 'text/plain'): Promise<boolean> {
  let dl: Downloads | null = null;
  try {
    dl = ((await window.claude?.use('downloads')) as Downloads | null | undefined) ?? null;
  } catch {
    dl = null;
  }
  if (dl) {
    try {
      await dl.save({ filename, data });
      ui.toast(done);
      return true;
    } catch (err) {
      if ((err as { code?: string })?.code === 'declined') return false;
      // fall through to a plain download
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([data], { type: `${mime};charset=utf-8` }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    ui.toast(done);
    return true;
  } catch {
    ui.toast(t('The file couldn’t be saved. Try again in a moment.'));
    return false;
  }
}

/** Copy text to the clipboard, falling back to a message when the viewer refuses. */
export async function copyText(text: string, done = t('Copied')): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast(done);
  } catch {
    ui.toast(t('Copying isn’t available here. Use Save instead.'));
  }
}

export async function exportData(kind: 'csv' | 'json'): Promise<void> {
  if (!store.entries().some((e) => e.source !== 'sample') && !store.inboxItems().length) {
    ui.toast(t('There is nothing to export yet.'));
    return;
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const tsk = Date.now();
  const ok = kind === 'csv'
    ? await saveTextFile(`tempo-${stamp}.csv`, `\uFEFF${toCsv(store.snap, tsk)}`, t('Spreadsheet saved'), 'text/csv')
    : await saveTextFile(`tempo-backup-${stamp}.json`, toBackup(store.snap, tsk), t('Backup saved'), 'application/json');
  if (ok && kind === 'json') noteBackup(tsk);
}

/** Add what a plan describes. One Undo takes all of it back. */
export function applyImport(plan: ImportPlan): void {
  const tsk = Date.now();
  const cats = plan.addCategories.map((c) => store.saveCategory({ ...c, deleted: false }, tsk));
  const addedTasks = plan.addTasks.length ? store.saveTasks(plan.addTasks.map((x) => ({ ...x, deleted: false })), tsk) : [];
  const addedProjects = plan.addProjects.map((x) => store.saveProject({ ...x, deleted: false }, tsk));
  const addedGoals = plan.addGoals.map((x) => store.saveGoal({ ...x, deleted: false }, tsk));
  plan.addReflections.forEach((r) => store.saveReflection({ week: r.week, mood: r.mood, wentWell: r.wentWell, change: r.change }, tsk));
  store.upsertMany([...plan.addEntries, ...plan.updateEntries.map((u) => u.after)], tsk);
  const parts = [
    plan.addEntries.length ? t('{n} added', { n: plan.addEntries.length }) : '',
    plan.updateEntries.length ? t('{n} updated', { n: plan.updateEntries.length }) : '',
  ].filter(Boolean);
  ui.toast(t('Imported: {v}', { v: parts.join(', ') || t('nothing new') }), {
    label: t('Undo'),
    run: () => {
      const u = Date.now();
      store.upsertMany([...plan.addEntries.map((e) => ({ ...e, deleted: true })), ...plan.updateEntries.map((x) => x.before)], u);
      cats.forEach((c) => store.saveCategory({ ...c, deleted: true }, u));
      if (addedTasks.length) store.saveTasks(addedTasks.map((x) => ({ ...x, deleted: true })), u);
      addedProjects.forEach((x) => store.saveProject({ ...x, deleted: true }, u));
      addedGoals.forEach((x) => store.saveGoal({ ...x, deleted: true }, u));
    },
  });
}


/* ---------- my day and the activity library ---------- */

/** Change when a day begins. Nothing stored moves; days are only read differently. */
export function setDayChange(minutes: number): void {
  const tsk = Date.now();
  store.setPrefs({ dayChange: minutes }, tsk);
  ui.toast(minutes ? t('Your day now starts at {time}', { time: clockText(minutes) }) : t('Your day now starts at midnight'));
}

/** Replace a category's activities. */
export function saveActivities(categoryId: ID, list: import('./core/types').Activity[]): void {
  const cat = store.snap.categories[categoryId];
  if (!cat) return;
  store.saveCategory({ ...cat, activities: list.map(tidyActivity).filter((a) => a.name) }, Date.now());
}

/**
 * Add a suggested activity to a category. Optionally fill in the category of past entries that had none and tidy the
 * spelling of past titles: both are choices the person ticked, and one Undo puts everything back.
 */
export function acceptActivity(sug: ActivitySuggestion, opts: { categoryId: ID; name: string; fillEmpty: boolean; respell: boolean }): void {
  const tsk = Date.now();
  const cat = store.snap.categories[opts.categoryId];
  if (!cat) return;
  const prevCat = cat;
  const activity = { ...activityFromSuggestion(sug, newId()), name: opts.name.trim() || sug.name };
  const aliases = [...activity.aliases, ...(sug.name !== activity.name ? [sug.name] : [])];
  store.saveCategory({ ...cat, activities: [...(cat.activities ?? []), tidyActivity({ ...activity, aliases })] }, tsk);
  const before: Entry[] = [];
  const after: Entry[] = [];
  const touch = new Map<ID, Entry>();
  const ids = new Set<ID>();
  if (opts.fillEmpty) for (const id of sug.uncategorised) ids.add(id);
  if (opts.respell) for (const id of sug.respelled) ids.add(id);
  for (const id of ids) {
    const e = store.snap.entries[id];
    if (!e || e.deleted) continue;
    const next: Entry = { ...e };
    if (opts.fillEmpty && !e.categoryId) next.categoryId = opts.categoryId;
    if (opts.respell && e.title.trim() !== activity.name) next.title = activity.name;
    if (next.categoryId !== e.categoryId || next.title !== e.title) { touch.set(id, e); after.push(next); }
  }
  for (const e of touch.values()) before.push(e);
  if (after.length) store.upsertMany(after, tsk);
  const bits = [after.length ? tn(after.length, '{n} past entry tidied', '{n} past entries tidied') : ''].filter(Boolean);
  ui.toast(t('Added {name} to {name2}{v}', { name: activity.name, name2: cat.name, v: bits.length ? ` · ${bits[0]}` : '' }), {
    label: t('Undo'),
    run: () => {
      store.saveCategory(prevCat, Date.now());
      if (before.length) store.upsertMany(before, Date.now());
    },
  });
}

// Views remember "the day I am looking at" as a timestamp; when the day change moves (settings load or are edited), aim them at today again.
store.onDayChange = () => {
  const tsk = Date.now();
  ui.set({ day: startOfDay(tsk), planDay: tomorrowKey(tsk), report: { mode: ui.state.report.mode, anchor: tsk } });
};


/* ---------- voice ---------- */

/** Do what a spoken sentence meant. Everything here can be undone from the screen it leaves behind. */
export function runVoiceIntent(intent: VoiceIntent): void {
  const tsk = Date.now();
  const running = store.running();
  switch (intent.kind) {
    case 'start': {
      const wasRunning = !!running;
      startFromSuggestion({ title: intent.title, categoryId: intent.categoryId, tags: [], data: {} } as unknown as StartSuggestion, (intent.agoMin ?? 0) * MIN);
      if (!wasRunning) ui.toast(t('Started {title}', { title: intent.title }), { label: t('Undo'), run: () => discardTimer() });
      return;
    }
    case 'stop':
      stopTimer(intent.agoMin ? tsk - intent.agoMin * MIN : undefined);
      return;
    case 'pause':
    case 'resume':
      if (running) togglePause();
      ui.toast(intent.kind === 'pause' ? t('Paused') : t('Resumed'));
      return;
    case 'recall':
      ui.openReconstruct(ui.state.day, intent.text);
      return;
    default:
      return;
  }
}
