import { locale, t } from '../i18n';
// src/core/tasks.ts
import type { Category, ChecklistItem, Entry, ID, Project, Repeat, Task, TaskPriority } from './types';
import { DAY, HOUR, MIN, activeMs, addDays, dayChange, dayStartOn, fmtDuration, startOfDay } from './time';
import { matchCategory } from './parse';
import { matchProject } from './projects';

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

/** The start of the day a key names (local midnight, or the personal day change). Built from parts, so a daylight-saving change never shifts the date. */
export function fromDayKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return dayStartOn(y, m - 1, d);
}

export const addDaysKey = (key: string, n: number): string => dayKey(addDays(fromDayKey(key), n));

/** The key of the personal day `now` falls in (at 1am, with the day starting at 5am, that is still yesterday). */
export const todayKey = (now: number): string => dayKey(startOfDay(now));
export const tomorrowKey = (now: number): string => addDaysKey(todayKey(now), 1);

/** "Today", "Tomorrow", "Yesterday", a weekday within the next week, otherwise "Mon, Dec 7". */
export function fmtPlanDay(key: string | null, now: number): string {
  if (!key) return t('Inbox');
  const diff = Math.round((fromDayKey(key) - startOfDay(now)) / DAY);
  if (diff === 0) return t('Today');
  if (diff === 1) return t('Tomorrow');
  if (diff === -1) return t('Yesterday');
  const d = new Date(fromDayKey(key));
  if (diff > 1 && diff < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale(), sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export const PRIORITY_LABEL: Record<TaskPriority, string> = { get 0() { return t('No priority'); }, get 1() { return t('Important'); }, get 2() { return t('Urgent'); } };

export const REPEAT_LABEL: Record<Repeat, string> = {
  get daily() { return t('Every day'); },
  get weekdays() { return t('Every weekday'); },
  get weekly() { return t('Every week'); },
  get monthly() { return t('Every month'); },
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
  at?: string;
  projectId?: ID | null;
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
    ...(draft.at ? { at: draft.at } : {}),
    ...(draft.projectId ? { projectId: draft.projectId } : {}),
    order,
    done: false,
    createdAt: now,
    updatedAt: now,
  });
}

/** Trim, clamp and drop anything the editor could have left half-finished. */
export function cleanTask(tsk: Task): Task {
  const estimate = tsk.estimate && tsk.estimate > 0 ? Math.min(12 * 60, Math.round(tsk.estimate)) : null;
  const subtasks: ChecklistItem[] = tsk.subtasks
    .map((s) => ({ ...s, text: s.text.trim().slice(0, 120) }))
    .filter((s) => s.text);
  const { repeat, at, projectId, ...rest } = tsk;
  return {
    ...rest,
    title: tsk.title.trim().replace(/\s+/g, ' ').slice(0, 160),
    notes: tsk.notes.slice(0, 4000),
    tags: [...new Set(tsk.tags.map((x) => x.trim().toLowerCase()).filter(Boolean))],
    day: isDayKey(tsk.day) ? tsk.day : null,
    estimate,
    subtasks,
    ...(repeat ? { repeat } : {}),
    ...(isClock(at) ? { at } : {}),
    ...(projectId ? { projectId } : {}),
  };
}

/* ---------- planned time of day ---------- */

export const isClock = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

const clock = (h: number, m: number): string => `${pad(h)}:${pad(m)}`;

/** "15:30" as the person's clock shows it: "3:30 PM" or "15:30". */
export function fmtClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

/** When a timed task starts and (by its estimate, or half an hour) ends. Null for a task with no day or time. */
export function taskWindow(tsk: Task): { start: number; end: number } | null {
  if (!tsk.day || !isClock(tsk.at)) return null;
  const [h, m] = tsk.at.split(':').map(Number);
  const [y, mo, d] = tsk.day.split('-').map(Number);
  // A time earlier than the day change (01:30 on a day that starts at 05:00) belongs to the end of that day.
  const late = h * 60 + m < dayChange() ? 1 : 0;
  const start = new Date(y, mo - 1, d + late, h, m).getTime();
  return { start, end: start + (tsk.estimate ?? 30) * MIN };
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
  /** Planned start as HH:MM, when the text names a time. */
  at?: string;
  priority: TaskPriority;
  repeat?: Repeat;
  /** The project named with +name, when it exists. */
  projectId: ID | null;
  /** A +name that matches no project: it is created when the task is saved. */
  newProject?: string;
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
  const tsk = text.trim();
  if (!tsk) return null;
  let ms: number | null = null;
  if (/^\d+$/.test(tsk)) ms = Number(tsk) * MIN;
  else {
    const m = DURATION_RE.exec(tsk);
    if (m) ms = Number(m[1].replace(',', '.')) * (m[2].toLowerCase().startsWith('h') ? HOUR : MIN) + (m[3] ? Number(m[3]) * MIN : 0);
  }
  return ms !== null && ms >= MIN && ms <= 12 * HOUR ? Math.round(ms / MIN) : null;
}

export function parseTask(input: string, categories: Category[], now: number, defaultDay: string | null = null, projects: Project[] = []): ParsedTask {
  let rest = ` ${input.trim()} `;
  const understood: string[] = [];
  const today = startOfDay(now);

  const tags: string[] = [];
  rest = rest.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_m, sp: string, tsk: string) => {
    tags.push(tsk.toLowerCase());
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

  // +project or +"two words". A name that matches nothing becomes a new project when the task is saved.
  let project: Project | null = null;
  let newProject: string | undefined;
  rest = rest.replace(/(^|\s)\+(?:"([^"]+)"|([\p{L}\p{N}_-]+))/gu, (m, sp: string, quoted: string | undefined, word: string | undefined) => {
    if (project || newProject) return m;
    const name = (quoted ?? word ?? '').trim();
    const hit = matchProject(name, projects);
    if (hit) project = hit;
    else if (name) newProject = name;
    return sp;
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

  // A time of day: "3pm", "at 15:30", "9-10am", "at 9". A range also gives the length.
  let at: string | undefined;
  let rangeMin: number | null = null;
  const hour12 = (h: number, ap: string) => (h % 12) + (ap === 'pm' ? 12 : 0);
  const setRange = (a: number, b: number) => {
    const len = b - a;
    if (len >= 1 && len <= 12 * 60) rangeMin = len;
  };
  let tm: RegExpExecArray | null;
  if ((tm = /(?:\bat\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(rest)) && Number(tm[1]) >= 1 && Number(tm[1]) <= 12 && Number(tm[4]) >= 1 && Number(tm[4]) <= 12) {
    const endAp = tm[6].toLowerCase();
    // "11-1pm" starts in the morning; "3-4pm" starts in the afternoon.
    const startAp = tm[3] ? tm[3].toLowerCase() : Number(tm[1]) % 12 > Number(tm[4]) % 12 && endAp === 'pm' ? 'am' : endAp;
    const a = hour12(Number(tm[1]), startAp) * 60 + Number(tm[2] ?? 0);
    const b = hour12(Number(tm[4]), endAp) * 60 + Number(tm[5] ?? 0);
    at = clock(Math.floor(a / 60), a % 60);
    setRange(a, b);
    rest = rest.replace(tm[0], ' ');
  } else if ((tm = /(?:\bat\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(rest)) && Number(tm[1]) >= 1 && Number(tm[1]) <= 12) {
    at = clock(hour12(Number(tm[1]), tm[3].toLowerCase()), Number(tm[2] ?? 0));
    rest = rest.replace(tm[0], ' ');
  } else if ((tm = /(?:\bat\s+)?(?<![\d:-])\b([01]?\d|2[0-3]):([0-5]\d)\b(?!:\d)(?:\s*(?:-|–|to|until)\s*([01]?\d|2[0-3]):([0-5]\d)\b)?/i.exec(rest))) {
    at = clock(Number(tm[1]), Number(tm[2]));
    if (tm[3]) setRange(Number(tm[1]) * 60 + Number(tm[2]), Number(tm[3]) * 60 + Number(tm[4]));
    rest = rest.replace(tm[0], ' ');
  } else if ((tm = /\bat\s+(\d{1,2})\b(?!\s*(?:am|pm|:|[a-z]))/i.exec(rest)) && Number(tm[1]) <= 23) {
    // A bare "at 3" means mid-afternoon, "at 9" means morning.
    const h = Number(tm[1]);
    at = clock(h >= 1 && h <= 6 ? h + 12 : h, 0);
    rest = rest.replace(tm[0], ' ');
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
    let target = dayStartOn(y, month, Number(m[2]));
    if (target < today) target = dayStartOn(++y, month, Number(m[2]));
    day = dayKey(target);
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

  if (estimate === null && rangeMin !== null) estimate = rangeMin;

  const title = rest.replace(/\b(on|by|at|for)\s*$/i, '').replace(/\s+/g, ' ').trim();

  const cat = category as Category | null;
  if (dayGiven) understood.push(fmtPlanDay(day, now));
  if (at) understood.push(fmtClock(at));
  if (estimate) understood.push(fmtEstimate(estimate));
  if (priority) understood.push(PRIORITY_LABEL[priority]);
  if (cat) understood.push(cat.name);
  if (tags.length) understood.push(tags.map((tsk) => `#${tsk}`).join(' '));
  if (repeat) understood.push(REPEAT_LABEL[repeat].toLowerCase());
  const proj = project as Project | null;
  if (proj) understood.push(`+${proj.name}`);
  else if (newProject) understood.push(t('New project “{name}”', { name: newProject }));
  return { title, categoryId: cat ? cat.id : null, tags, day, dayGiven, estimate, priority, ...(repeat ? { repeat } : {}), ...(at ? { at } : {}), projectId: proj ? proj.id : null, ...(newProject ? { newProject } : {}), understood };
}

/* ---------- reading the plan ---------- */

export const byOrder = (a: Task, b: Task): number => a.order - b.order || a.createdAt - b.createdAt;

/** A day's running order: tasks with a planned time come first, by time; the rest follow in the order they were arranged. */
export const byPlan = (a: Task, b: Task): number =>
  (a.at ? 0 : 1) - (b.at ? 0 : 1) || (a.at && b.at ? a.at.localeCompare(b.at) : 0) || byOrder(a, b);

const live = (tasks: Task[]): Task[] => tasks.filter((tsk) => !tsk.deleted);

/** One day's tasks: open ones in the planned order, finished ones after them in the order they were finished. */
export function tasksOn(tasks: Task[], key: string | null): { open: Task[]; done: Task[] } {
  const here = live(tasks).filter((tsk) => tsk.day === key);
  return {
    open: here.filter((tsk) => !tsk.done).sort(byPlan),
    done: here.filter((tsk) => tsk.done).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0)),
  };
}

/** Open tasks that were never scheduled. */
export const inboxTasks = (tasks: Task[]): Task[] => live(tasks).filter((tsk) => tsk.day === null && !tsk.done).sort(byOrder);

/** Open tasks planned for a day that has already passed. */
export function overdueTasks(tasks: Task[], today: string): Task[] {
  return live(tasks)
    .filter((tsk) => !tsk.done && tsk.day !== null && tsk.day < today)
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
  const here = live(tasks).filter((tsk) => tsk.day === key);
  const sum = (list: Task[]) => list.reduce((n, tsk) => n + (tsk.estimate ?? 0), 0);
  const done = here.filter((tsk) => tsk.done);
  const open = here.filter((tsk) => !tsk.done);
  const planned = sum(here);
  const capacity = Math.max(1, capacityMin);
  return {
    count: here.length,
    doneCount: done.length,
    planned,
    doneMin: sum(done),
    openMin: sum(open),
    unestimated: open.filter((tsk) => !tsk.estimate).length,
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
export function nextInstance(tsk: Task, id: ID, today: string, order: number, now: number): Task | null {
  if (!tsk.repeat) return null;
  return {
    ...tsk,
    id,
    day: nextRepeatDay(tsk.day, tsk.repeat, today),
    subtasks: tsk.subtasks.map((s) => ({ ...s, done: false })),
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
export const nextOrder = (list: Task[]): number => list.reduce((n, tsk) => Math.max(n, tsk.order), 0) + 1;

/**
 * Move `id` to `toIndex` within `list` (already in display order) and renumber. Only tasks whose order changed are
 * returned, so a move writes as little as possible.
 */
export function reorder(list: Task[], id: ID, toIndex: number): Task[] {
  const from = list.findIndex((tsk) => tsk.id === id);
  if (from < 0) return [];
  const next = list.slice();
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, moved);
  const out: Task[] = [];
  next.forEach((tsk, i) => {
    if (tsk.order !== i + 1) out.push({ ...tsk, order: i + 1 });
  });
  return out;
}

export const subtaskProgress = (tsk: Task): { done: number; total: number } => ({
  done: tsk.subtasks.filter((s) => s.done).length,
  total: tsk.subtasks.length,
});

/* ---------- learning from what you did before ---------- */

export interface TaskHint {
  /** Minutes this usually takes, from how long it really took before (or the last estimate). */
  estimate: number | null;
  categoryId: ID | null;
  /** How many times a task with this name already exists. */
  runs: number;
}

const normTitle = (tsk: string): string => tsk.trim().toLowerCase().replace(/\s+/g, ' ');

/** What earlier tasks with the same name suggest: how long it takes and where it belongs. */
export function taskHint(title: string, tasks: Task[], spent: Map<ID, number>): TaskHint | null {
  const key = normTitle(title);
  if (key.length < 3) return null;
  const past = live(tasks).filter((tsk) => normTitle(tsk.title) === key).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!past.length) return null;
  const tracked = past
    .filter((tsk) => tsk.done)
    .map((tsk) => Math.round((spent.get(tsk.id) ?? 0) / MIN))
    .filter((m) => m >= 5)
    .sort((a, b) => a - b);
  let estimate: number | null = null;
  if (tracked.length) estimate = Math.max(5, Math.round(tracked[Math.floor(tracked.length / 2)] / 5) * 5);
  else estimate = past.find((tsk) => tsk.estimate)?.estimate ?? null;
  const categoryId = past.find((tsk) => tsk.categoryId)?.categoryId ?? null;
  if (estimate === null && categoryId === null) return null;
  return { estimate, categoryId, runs: past.length };
}
