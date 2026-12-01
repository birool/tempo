// src/core/tasks.ts
import type { Category, ChecklistItem, Entry, ID, Repeat, Task, TaskPriority } from './types';
import { DAY, HOUR, MIN, activeMs, addDays, fmtDuration, startOfDay } from './time';
import { matchCategory } from './parse';

/**
 * Planning is pure data and pure functions, like the rest of core: the interface asks these questions and
 * never works them out itself. A task lives on one calendar day (a YYYY-MM-DD key) or in the inbox.
 */

/* ---------- day keys ---------- */

const pad = (n: number) => String(n).padStart(2, '0');

export const dayKey = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const isDayKey = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Local midnight of a day key. Built from parts, so a daylight-saving change never shifts the date. */
export function fromDayKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

export const addDaysKey = (key: string, n: number): string => dayKey(addDays(fromDayKey(key), n));

export const todayKey = (now: number): string => dayKey(now);
export const tomorrowKey = (now: number): string => addDaysKey(dayKey(now), 1);

/** "Today", "Tomorrow", "Yesterday", a weekday within the next week, otherwise "Mon, Dec 7". */
export function fmtPlanDay(key: string | null, now: number): string {
  if (!key) return 'Inbox';
  const diff = Math.round((fromDayKey(key) - startOfDay(now)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const d = new Date(fromDayKey(key));
  if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString([], sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export const PRIORITY_LABEL: Record<TaskPriority, string> = { 0: 'No priority', 1: 'Important', 2: 'Urgent' };

export const REPEAT_LABEL: Record<Repeat, string> = {
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
};

export const fmtEstimate = (min: number): string => fmtDuration(min * MIN);

/* ---------- making and cleaning tasks ---------- */

export interface TaskDraft {
  title: string;
  notes?: string;
  categoryId?: ID | null;
  tags?: string[];
  day?: string | null;
  estimate?: number | null;
  priority?: TaskPriority;
  repeat?: Repeat;
}

export function makeTask(id: ID, draft: TaskDraft, order: number, now: number): Task {
  return cleanTask({
    id,
    title: draft.title,
    notes: draft.notes ?? '',
    categoryId: draft.categoryId ?? null,
    tags: draft.tags ?? [],
    day: draft.day ?? null,
    estimate: draft.estimate ?? null,
    priority: draft.priority ?? 0,
    subtasks: [],
    ...(draft.repeat ? { repeat: draft.repeat } : {}),
    order,
    done: false,
    createdAt: now,
    updatedAt: now,
  });
}

/** Trim, clamp and drop anything the editor could have left half-finished. */
export function cleanTask(t: Task): Task {
  const estimate = t.estimate && t.estimate > 0 ? Math.min(12 * 60, Math.round(t.estimate)) : null;
  const subtasks: ChecklistItem[] = t.subtasks
    .map((s) => ({ ...s, text: s.text.trim().slice(0, 120) }))
    .filter((s) => s.text);
  const { repeat, ...rest } = t;
  return {
    ...rest,
    title: t.title.trim().replace(/\s+/g, ' ').slice(0, 160),
    notes: t.notes.slice(0, 4000),
    tags: [...new Set(t.tags.map((x) => x.trim().toLowerCase()).filter(Boolean))],
    day: isDayKey(t.day) ? t.day : null,
    estimate,
    subtasks,
    ...(repeat ? { repeat } : {}),
  };
}

/* ---------- natural entry: "call dentist tomorrow 30m !high #health" ---------- */

export interface ParsedTask {
  title: string;
  categoryId: ID | null;
  tags: string[];
  day: string | null;
  /** True when the text itself named a day (or the inbox), so it wins over the screen's default day. */
  dayGiven: boolean;
  estimate: number | null;
  priority: TaskPriority;
  repeat?: Repeat;
  /** Plain-language notes on what was understood, shown beside the field before anything is saved. */
  understood: string[];
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6,
};
const WEEKDAY_WORDS = 'monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sunday';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// A unit must not run into more letters ("10 meetings"), but may run into digits ("1h30m").
const DURATION_RE = /(?:\b(?:for|about|around|takes?|est\.?)\s+)?(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)(?![a-z])(?:\s*(\d+)\s*(minutes?|mins?|m)(?![a-z]))?/i;
const REPEAT_RE = new RegExp(
  `\\b(?:every\\s+(day|weekday|weekdays|week|month|${WEEKDAY_WORDS})|(daily|weekdays|weekly|monthly))\\b`,
  'i',
);
const WEEKDAY_RE = new RegExp(`\\b(?:(next|this|on)\\s+)?(${WEEKDAY_WORDS})\\b`, 'i');

/** Days from `from` to the next given weekday (never zero unless `allowToday`). */
function daysUntil(from: number, weekday: number, allowToday: boolean): number {
  const ahead = (weekday - new Date(from).getDay() + 7) % 7;
  return ahead === 0 && !allowToday ? 7 : ahead;
}

/** Minutes from a typed estimate: "45", "45m", "1.5h", "1h30m". Null when there is nothing sensible to read. */
export function parseMinutes(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  let ms: number | null = null;
  if (/^\d+$/.test(t)) ms = Number(t) * MIN;
  else {
    const m = DURATION_RE.exec(t);
    if (m) ms = Number(m[1].replace(',', '.')) * (m[2].toLowerCase().startsWith('h') ? HOUR : MIN) + (m[3] ? Number(m[3]) * MIN : 0);
  }
  return ms !== null && ms >= MIN && ms <= 12 * HOUR ? Math.round(ms / MIN) : null;
}

export function parseTask(input: string, categories: Category[], now: number, defaultDay: string | null = null): ParsedTask {
  let rest = ` ${input.trim()} `;
  const understood: string[] = [];
  const today = startOfDay(now);

  const tags: string[] = [];
  rest = rest.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_m, sp: string, t: string) => {
    tags.push(t.toLowerCase());
    return sp;
  });

  let category: Category | null = null;
  rest = rest.replace(/(^|\s)@([\p{L}\p{N}-]+)/gu, (m, sp: string, name: string) => {
    const c = matchCategory(name, categories);
    if (c && !category) {
      category = c;
      return sp;
    }
    return m;
  });

  let priority: TaskPriority = 0;
  rest = rest.replace(/(^|\s)(!{1,2}|!(?:high|urgent|med|medium|important))(?=\s)/gi, (_m, sp: string, p: string) => {
    const w = p.toLowerCase();
    priority = w === '!!' || w === '!high' || w === '!urgent' ? 2 : 1;
    return sp;
  });

  let repeat: Repeat | undefined;
  let repeatWeekday: number | null = null;
  const rep = REPEAT_RE.exec(rest);
  if (rep) {
    const w = (rep[1] ?? rep[2]).toLowerCase();
    if (w === 'day' || w === 'daily') repeat = 'daily';
    else if (w === 'weekday' || w === 'weekdays') repeat = 'weekdays';
    else if (w === 'week' || w === 'weekly') repeat = 'weekly';
    else if (w === 'month' || w === 'monthly') repeat = 'monthly';
    else {
      repeat = 'weekly';
      repeatWeekday = WEEKDAYS[w] ?? null;
    }
    rest = rest.replace(rep[0], ' ');
  }

  let estimate: number | null = null;
  rest = rest.replace(/(^|\s)~(?=\d)/g, '$1');
  const dur = DURATION_RE.exec(rest);
  if (dur) {
    const unit = dur[2].toLowerCase().startsWith('h') ? HOUR : MIN;
    const ms = Number(dur[1].replace(',', '.')) * unit + (dur[3] ? Number(dur[3]) * MIN : 0);
    if (ms >= MIN && ms <= 12 * HOUR) {
      estimate = Math.round(ms / MIN);
      rest = rest.replace(dur[0], ' ');
    }
  }

  // The day. The first rule that matches wins.
  let day: string | null = defaultDay;
  let dayGiven = false;
  const setDay = (offset: number) => {
    day = dayKey(addDays(today, offset));
    dayGiven = true;
  };
  let m: RegExpExecArray | null;
  if ((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(rest)) && isDayKey(m[0])) {
    day = m[0];
    dayGiven = true;
    rest = rest.replace(m[0], ' ');
  } else if ((m = /\bin\s+(\d{1,2})\s+(day|days|week|weeks)\b/i.exec(rest))) {
    setDay(Number(m[1]) * (m[2].toLowerCase().startsWith('week') ? 7 : 1));
    rest = rest.replace(m[0], ' ');
  } else if ((m = /\bnext\s+week\b/i.exec(rest))) {
    setDay(daysUntil(today, 1, false));
    rest = rest.replace(m[0], ' ');
  } else if ((m = /\b(tomorrow|tmrw|tmr)\b/i.exec(rest))) {
    setDay(1);
    rest = rest.replace(m[0], ' ');
  } else if ((m = /\b(today|tonight)\b/i.exec(rest))) {
    setDay(0);
    rest = rest.replace(m[0], ' ');
  } else if ((m = /\b(someday|inbox|later)\b/i.exec(rest))) {
    day = null;
    dayGiven = true;
    rest = rest.replace(m[0], ' ');
  } else if ((m = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i').exec(rest)) && Number(m[2]) >= 1 && Number(m[2]) <= 31) {
    const month = MONTHS.indexOf(m[1].toLowerCase());
    let y = new Date(now).getFullYear();
    let target = new Date(y, month, Number(m[2]));
    if (target.getTime() < today) target = new Date(++y, month, Number(m[2]));
    day = dayKey(target.getTime());
    dayGiven = true;
    rest = rest.replace(m[0], ' ');
  } else if ((m = WEEKDAY_RE.exec(rest))) {
    setDay(daysUntil(today, WEEKDAYS[m[2].toLowerCase()], (m[1] ?? '').toLowerCase() === 'this'));
    rest = rest.replace(m[0], ' ');
  }
  if (repeatWeekday !== null && !dayGiven) setDay(daysUntil(today, repeatWeekday, false));
  // A repeating task with no day starts today, so it shows up in a plan.
  if (repeat && day === null && !dayGiven) {
    day = dayKey(today);
    dayGiven = true;
  }

  const title = rest.replace(/\b(on|by|at|for)\s*$/i, '').replace(/\s+/g, ' ').trim();

  const cat = category as Category | null;
  if (dayGiven) understood.push(fmtPlanDay(day, now));
  if (estimate) understood.push(fmtEstimate(estimate));
  if (priority) understood.push(PRIORITY_LABEL[priority]);
  if (cat) understood.push(cat.name);
  if (tags.length) understood.push(tags.map((t) => `#${t}`).join(' '));
  if (repeat) understood.push(REPEAT_LABEL[repeat].toLowerCase());
  return { title, categoryId: cat ? cat.id : null, tags, day, dayGiven, estimate, priority, ...(repeat ? { repeat } : {}), understood };
}

/* ---------- reading the plan ---------- */

export const byOrder = (a: Task, b: Task): number => a.order - b.order || a.createdAt - b.createdAt;

const live = (tasks: Task[]): Task[] => tasks.filter((t) => !t.deleted);

/** One day's tasks: open ones in the planned order, finished ones after them in the order they were finished. */
export function tasksOn(tasks: Task[], key: string | null): { open: Task[]; done: Task[] } {
  const here = live(tasks).filter((t) => t.day === key);
  return {
    open: here.filter((t) => !t.done).sort(byOrder),
    done: here.filter((t) => t.done).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0)),
  };
}

/** Open tasks that were never scheduled. */
export const inboxTasks = (tasks: Task[]): Task[] => live(tasks).filter((t) => t.day === null && !t.done).sort(byOrder);

/** Open tasks planned for a day that has already passed. */
export function overdueTasks(tasks: Task[], today: string): Task[] {
  return live(tasks)
    .filter((t) => !t.done && t.day !== null && t.day < today)
    .sort((a, b) => (a.day as string).localeCompare(b.day as string) || byOrder(a, b));
}

export interface DayLoad {
  count: number;
  doneCount: number;
  /** Minutes estimated for everything planned, finished or not. */
  planned: number;
  doneMin: number;
  openMin: number;
  /** Open tasks that have no estimate, so the total is a floor. */
  unestimated: number;
  capacity: number;
  /** planned / capacity, uncapped. */
  fraction: number;
  over: boolean;
  /** Minutes still free in the day (never below zero). */
  free: number;
}

export function dayLoad(tasks: Task[], key: string, capacityMin: number): DayLoad {
  const here = live(tasks).filter((t) => t.day === key);
  const sum = (list: Task[]) => list.reduce((n, t) => n + (t.estimate ?? 0), 0);
  const done = here.filter((t) => t.done);
  const open = here.filter((t) => !t.done);
  const planned = sum(here);
  const capacity = Math.max(1, capacityMin);
  return {
    count: here.length,
    doneCount: done.length,
    planned,
    doneMin: sum(done),
    openMin: sum(open),
    unestimated: open.filter((t) => !t.estimate).length,
    capacity,
    fraction: planned / capacity,
    over: planned > capacity,
    free: Math.max(0, capacity - planned),
  };
}

/** Load for each of `n` consecutive days, used for the week-ahead strip. */
export function weekAhead(tasks: Task[], from: string, n: number, capacityMin: number): { key: string; count: number; open: number; load: DayLoad }[] {
  return Array.from({ length: n }, (_, i) => {
    const key = addDaysKey(from, i);
    const load = dayLoad(tasks, key, capacityMin);
    return { key, count: load.count, open: load.count - load.doneCount, load };
  });
}

/* ---------- time spent ---------- */

/** Active time per task id, from the entries that were started from a task. */
export function spentByTask(entries: Entry[], now: number): Map<ID, number> {
  const out = new Map<ID, number>();
  for (const e of entries) {
    if (e.deleted || !e.taskId) continue;
    out.set(e.taskId, (out.get(e.taskId) ?? 0) + activeMs(e, now));
  }
  return out;
}

/* ---------- repeating ---------- */

function stepDay(key: string, repeat: Repeat): string {
  const base = fromDayKey(key);
  if (repeat === 'daily') return dayKey(addDays(base, 1));
  if (repeat === 'weekly') return dayKey(addDays(base, 7));
  if (repeat === 'weekdays') {
    let n = 1;
    while ([0, 6].includes(new Date(addDays(base, n)).getDay())) n++;
    return dayKey(addDays(base, n));
  }
  const d = new Date(base);
  const want = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(want, last));
  return dayKey(target.getTime());
}

/**
 * The day a repeating task comes back on once it is finished: the first occurrence after today that keeps the task's
 * own rhythm (so finishing a Monday task on Wednesday still brings it back next Monday).
 */
export function nextRepeatDay(day: string | null, repeat: Repeat, today: string): string {
  let d = stepDay(day ?? today, repeat);
  for (let guard = 0; d <= today && guard < 800; guard++) d = stepDay(d, repeat);
  return d;
}

/** The fresh copy of a repeating task that appears when it is finished. */
export function nextInstance(t: Task, id: ID, today: string, order: number, now: number): Task | null {
  if (!t.repeat) return null;
  return {
    ...t,
    id,
    day: nextRepeatDay(t.day, t.repeat, today),
    subtasks: t.subtasks.map((s) => ({ ...s, done: false })),
    order,
    done: false,
    doneAt: undefined,
    carried: 0,
    createdAt: now,
    updatedAt: now,
    deleted: undefined,
  };
}

/* ---------- ordering ---------- */

/** The order value that puts a new task last in its list. */
export const nextOrder = (list: Task[]): number => list.reduce((n, t) => Math.max(n, t.order), 0) + 1;

/**
 * Move `id` to `toIndex` within `list` (already in display order) and renumber. Only tasks whose order changed are
 * returned, so a move writes as little as possible.
 */
export function reorder(list: Task[], id: ID, toIndex: number): Task[] {
  const from = list.findIndex((t) => t.id === id);
  if (from < 0) return [];
  const next = list.slice();
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, moved);
  const out: Task[] = [];
  next.forEach((t, i) => {
    if (t.order !== i + 1) out.push({ ...t, order: i + 1 });
  });
  return out;
}

export const subtaskProgress = (t: Task): { done: number; total: number } => ({
  done: t.subtasks.filter((s) => s.done).length,
  total: t.subtasks.length,
});
