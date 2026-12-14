import { t } from '../i18n';
import { fold } from './activities';
import { catchUpPlan, layout, type CatchUpState } from './catchup';
import type { Store, StartInput } from './state';
import { MIN } from './time';
import type { Entry, ID } from './types';

/**
 * Saving a catch-up. Everything the person reviewed is written in one logical change (`Store.batch`): the forgotten
 * timer gets its real end, the later activities, the context and what happened alongside are recorded, and the
 * pending timer starts. Nothing is written before this is called, and if anything fails nothing is kept.
 *
 * Ids are derived from the forgotten timer (`cu-<id>-p0`, `-s0`, `-c0`), so saving the same catch-up twice (a double
 * tap, a retry, a second device) overwrites the same records instead of adding a second set.
 */

export interface CatchUpReceipt {
  originId: ID;
  /** Records this save made or resurrected, newest last. */
  created: ID[];
  /** The records it changed, as they were before. */
  before: Entry[];
  /** What was left out on purpose, in plain words. */
  notes: string[];
}

export type CommitResult = { ok: true; receipt: CatchUpReceipt } | { ok: false; reason: string };

const sameMinute = (a: number, b: number): boolean => Math.round(a / MIN) === Math.round(b / MIN);

/** The parts of [start, end) that no existing span covers. */
export function freeSpans(start: number, end: number, taken: { start: number; end: number }[]): { start: number; end: number }[] {
  let free = [{ start, end }];
  for (const tsk of [...taken].sort((a, b) => a.start - b.start)) {
    free = free.flatMap((f) => {
      if (tsk.end <= f.start || tsk.start >= f.end) return [f];
      const out: { start: number; end: number }[] = [];
      if (tsk.start > f.start) out.push({ start: f.start, end: tsk.start });
      if (tsk.end < f.end) out.push({ start: tsk.end, end: f.end });
      return out;
    });
  }
  return free.filter((f) => f.end - f.start >= MIN);
}

export function commitCatchUp(store: Store, st: CatchUpState, pending: StartInput | null, now: number): CommitResult {
  const cur = store.snap.entries[st.origin.id];
  if (!cur || cur.deleted || cur.end !== null) return { ok: false, reason: t('That timer has already been stopped, so nothing was changed.') };
  const lay = layout(st);
  if (!lay.ok) return { ok: false, reason: lay.problems[0] ?? t('Something in the list does not fit yet.') };
  const plan = catchUpPlan(st);
  if (plan.stopAt <= cur.start) return { ok: false, reason: t('The timer cannot end before it began.') };
  const latest = Math.max(plan.stopAt, ...plan.create.map((c) => c.end), ...plan.secondaries.map((x) => x.end), plan.context?.end ?? 0);
  if (latest > now) return { ok: false, reason: t('Nothing can end in the future.') };

  const before: Entry[] = [{ ...cur }];
  const created: ID[] = [];
  const notes: string[] = [];
  const side = store.runningSecondary();
  if (side) before.push({ ...side });

  try {
    store.batch(() => {
      // 1. The forgotten timer gets its real end. (A secondary activity running beside it ends with it.)
      store.stopRunning(now, plan.stopAt);
      store.updateEntry(cur.id, { end: plan.stopAt, corrected: now, certainty: plan.originEstimated ? 'estimated' : cur.certainty }, now);

      // 2. Later activities, one after another. An identical entry that is already there is not added twice.
      const existing = store.entries().filter((e) => e.id !== cur.id);
      plan.create.forEach((c, i) => {
        const dup = existing.find((e) => e.end !== null && fold(e.title) === fold(c.title) && sameMinute(e.start, c.start) && sameMinute(e.end, c.end));
        if (dup && !dup.id.startsWith(`cu-${cur.id}-`)) {
          notes.push(t('{title} was already recorded for that time, so it was not added again.', { title: c.title }));
          return;
        }
        const id = `cu-${cur.id}-p${i}`;
        const prev = store.snap.entries[id];
        if (prev) before.push({ ...prev });
        const e = store.logEntry({ id, title: c.title, categoryId: c.categoryId, data: {}, ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), start: c.start, end: c.end, source: 'gap' }, now);
        if (c.estimated) store.updateEntry(e.id, { certainty: 'estimated' }, now);
        created.push(e.id);
      });

      // 3. What happened alongside. Only one at a time, so one that runs into a secondary activity already recorded is left out.
      const sides = store.secondaries().filter((x) => !x.id.startsWith(`cu-${cur.id}-`));
      const taken: { start: number; end: number }[] = sides.map((x) => ({ start: x.start, end: x.end ?? now }));
      plan.secondaries.forEach((s, i) => {
        if (taken.some((tsk) => s.start < tsk.end && tsk.start < s.end)) {
          notes.push(t('{title} overlaps something already recorded alongside, so it was left out.', { title: s.title }));
          return;
        }
        taken.push({ start: s.start, end: s.end });
        const id = `cu-${cur.id}-s${i}`;
        const prev = store.snap.entries[id];
        if (prev) before.push({ ...prev });
        const e = store.logKind('secondary', { id, title: s.title, categoryId: s.categoryId, ...(s.projectId ? { projectId: s.projectId } : {}), ...(s.taskId ? { taskId: s.taskId } : {}), start: s.start, end: s.end }, now);
        if (s.estimated) store.updateEntry(e.id, { certainty: 'estimated' }, now);
        created.push(e.id);
      });

      // 4. The context, once for the whole period. Where a context is already recorded, that part is left as it is.
      if (plan.context) {
        const ctxs = store.contexts().filter((x) => !x.id.startsWith(`cu-${cur.id}-`)).map((x) => ({ start: x.start, end: x.end ?? now }));
        const free = freeSpans(plan.context.start, plan.context.end, ctxs);
        if (free.length === 0) notes.push(t('{title} was not added: a context is already recorded for that time.', { title: plan.context.title }));
        free.forEach((f, i) => {
          const id = `cu-${cur.id}-c${i}`;
          const prev = store.snap.entries[id];
          if (prev) before.push({ ...prev });
          const e = store.logKind('context', { id, title: plan.context?.title ?? '', categoryId: null, start: f.start, end: f.end }, now);
          created.push(e.id);
        });
      }

      // 5. Then the timer that was about to start.
      if (pending) {
        const e = store.startEntry({ ...pending, start: Math.max(pending.start ?? now, plan.stopAt) }, now);
        created.push(e.id);
      }
    });
  } catch {
    return { ok: false, reason: t('Something went wrong while saving, so nothing was changed.') };
  }
  return { ok: true, receipt: { originId: cur.id, created, before, notes } };
}

/** Put everything back as it was before the save. */
export function revertCatchUp(store: Store, receipt: CatchUpReceipt, now: number): boolean {
  let reopened = true;
  store.batch(() => {
    for (const id of receipt.created) store.removeEntry(id, now);
    const origin = receipt.before.find((b) => b.id === receipt.originId);
    for (const b of receipt.before) {
      if (b.id === receipt.originId) continue;
      // Something that existed before (a secondary that was running, or a record a retry had resurrected).
      store.upsertMany([b], now);
    }
    if (origin) {
      reopened = store.reopen(origin.id, now);
      if (reopened) store.updateEntry(origin.id, { pauses: origin.pauses, corrected: origin.corrected, certainty: origin.certainty }, now);
    }
  });
  return reopened;
}
