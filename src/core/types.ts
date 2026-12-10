// src\core\types.ts
import type { ProjectExtras } from './project-extras';

export type ID = string;

/** A pause (break) inside an entry. `end === null` means the entry is paused right now. */
export interface Pause {
  start: number;
  end: number | null;
}

export type FieldType =
  | 'text'
  | 'longtext'
  | 'select'
  | 'dropdown'
  | 'multi'
  | 'number'
  | 'range'
  | 'people'
  | 'checklist'
  | 'rating'
  | 'date'
  | 'time'
  | 'duration'
  | 'checkbox'
  | 'location';

/** One contextual field a category can ask for. Pure data: the form renderer reads these. */
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  unit?: string;
  placeholder?: string;
  /** Shown as a chip on the running card (everything else sits under "More details"). */
  quick?: boolean;
  /** Prefill from the last entry in this category that had a value. */
  remember?: boolean;
  /** Short explanation shown under the label while filling it in. */
  help?: string;
  /**
   * Where choices and suggestions come from. Default `list`: only the options written here.
   * `history`: those plus what was entered in this field before.
   * `field`: those plus the values of another category's field (`sourceRef` = "categoryId:key").
   */
  source?: 'list' | 'history' | 'field';
  sourceRef?: string;
  /** Asked for when logging this by hand. Never blocks stopping a timer. */
  required?: boolean;
}

/**
 * How a task differs from its category's fields. Stored as differences only, so a task that needs nothing special
 * stores nothing and keeps following its category: change the category and the task follows.
 */
export interface TaskFields {
  /** Fields only this task has. Their keys never clash with the category's. */
  add?: FieldDef[];
  /** Keys of category fields this task does not use. Values already entered are kept. */
  hide?: string[];
  /** Keys (category or added) that must be filled in when logging time for this task by hand. */
  required?: string[];
  /** Keys in the order to show them. Anything not listed follows in its natural order. */
  order?: string[];
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export type FieldValue = string | number | boolean | string[] | ChecklistItem[] | [number | null, number | null] | null;
export type FieldData = Record<string, FieldValue>;

export interface Category {
  id: ID;
  name: string;
  /** Index into the 8 category colour tokens (--k0 .. --k7). */
  color: number;
  aliases: string[];
  fields: FieldDef[];
  /** Things you do often, named once: other spellings, how long they usually take, whether they are rest. See `activities.ts`. */
  activities?: Activity[];
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

/** A named thing you do often ("Namaz", "Sleep"). Lives inside a category; entries stay free text and are matched to it. */
export interface Activity {
  id: ID;
  name: string;
  /** Other ways it gets written: "namz", "ikindi namazı". Matching ignores case and accents. */
  aliases: string[];
  /** How long it usually takes, in minutes. Used when a timer is forgotten and when a day is recalled. */
  typicalMin?: number;
  /** Rest (sleep, a nap): shown, but kept out of "where my day went", the longest stretch and the hour view. */
  rest?: boolean;
}

export type EntrySource = 'timer' | 'manual' | 'capture' | 'gap' | 'sample';

export interface Secondary {
  id: ID;
  title: string;
  categoryId: ID | null;
  taskId?: ID;
  start: number;
  /** null while it runs; on a stopped entry an open interval counts as ended when the entry ended. */
  end: number | null;
}

export interface Entry {
  id: ID;
  title: string;
  categoryId: ID | null;
  tags: string[];
  start: number;
  /** null while running. */
  end: number | null;
  pauses: Pause[];
  data: FieldData;
  note: string;
  source: EntrySource;
  /** The planned task this time was spent on, if it was started from one. */
  taskId?: ID;
  /** The project this time counts toward: chosen directly, or inherited from the task it was started from. */
  projectId?: ID;
  /**
   * How sure the start and end are. Absent means confirmed: tracked live, or entered by someone who knew.
   * `estimated` marks a best guess (a reconstructed period, a suggested end time). Totals count it either way.
   */
  certainty?: 'estimated';
  /** When the times of a timer-tracked entry were changed by hand afterwards. Lets the day show what was edited. */
  corrected?: number;
  /**
   * Reserved for work sessions: intervals that share a `sessionId` belong to one broader stretch of work and may
   * span several tasks and projects. The interval stays the unit of time, so totals never double-count.
   */
  sessionId?: ID;
  /**
   * A note waiting to be placed in the day. `start` and `end` hold the rough window it happened in ("this morning",
   * or the whole day when unknown). While set it is kept out of the timeline, totals and gap checks.
   */
  inbox?: true;
  /**
   * Where or under what circumstances this time happened ("Café", "Office", "With friends"). A label on the primary
   * entry, never time of its own: it is inherited when you switch activity, and a stretch of consecutive entries with
   * the same label is one context session (see core/layers.ts).
   */
  ctx?: string;
  /**
   * Something done alongside this entry ("Socializing" while working). Each interval has its own start and end inside
   * this entry, at most one runs at a time, and none of it is ever added to the entry's time or to the day's total.
   */
  secondary?: Secondary[];
  /** Reserved for secondary context ("podcast", "waiting for a build"): noted beside the primary activity, never counted as time. */
  context?: string[];
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export interface Prefs {
  /** Local hour at which the "day" window starts and ends for gap detection. */
  dayStartHour: number;
  dayEndHour: number;
  /** Smallest untracked gap worth showing, in minutes. */
  minGapMinutes: number;
  /** When a day begins, in minutes after midnight. 0 = midnight; 360 = 06:00. Someone who sleeps at 3am can start their day at 6am. */
  dayChange: number;
  /** After this many minutes away, a running timer asks what to do. */
  awayMinutes: number;
  /** How many focused hours a realistic day holds. The plan's load bar is measured against it. */
  planHours: number;
  updatedAt: number;
}

/** What a goal looks at: any combination of a category, a tag and one piece of ongoing work (a thread key). */
export interface GoalScope {
  categoryId?: ID | null;
  tag?: string;
  thread?: string;
}

/**
 * Two kinds of goal. A `time` goal is a repeating target ("Learning, 5h a week"). An `outcome` goal is
 * something to finish ("Ship the pdf reader by Dec 20") with milestones, and the time spent on it is counted from its scope.
 */
export interface Goal {
  id: ID;
  kind: 'time' | 'outcome';
  title: string;
  scope: GoalScope;
  /** Time goals. */
  metric: 'hours' | 'sessions' | 'days';
  amount: number;
  period: 'day' | 'week';
  /** Outcome goals. */
  due?: string;
  milestones: ChecklistItem[];
  /** Optional estimate for an outcome goal, in hours. */
  budgetHours?: number;
  status: 'active' | 'done';
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

/** A short look back at one week, keyed by the Monday of that week (YYYY-MM-DD). */
export interface Reflection {
  week: string;
  mood?: number;
  wentWell: string;
  change: string;
  updatedAt: number;
}

export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'monthly';

/** 0 none, 1 important, 2 urgent. */
export type TaskPriority = 0 | 1 | 2;

/**
 * Something to do. A task is planned for one day (`day`, as YYYY-MM-DD) or sits in the inbox (`day: null`).
 * Time tracked against it comes from entries that carry its id, so the plan and the log stay one story.
 */
export interface Task {
  id: ID;
  title: string;
  notes: string;
  categoryId: ID | null;
  tags: string[];
  day: string | null;
  /** Minutes the task is expected to take. */
  estimate: number | null;
  /** Optional planned start, local time as HH:MM. Tasks without one are just "sometime that day". */
  at?: string;
  priority: TaskPriority;
  subtasks: ChecklistItem[];
  repeat?: Repeat;
  /** Position within its day or the inbox. Lower comes first. */
  order: number;
  done: boolean;
  doneAt?: number;
  /** How many times it slipped from one day to a later one. */
  carried?: number;
  /** For a repeating task that was finished: the copy that was created for its next turn. */
  spawned?: ID;
  /** The project this task belongs to, if any. */
  projectId?: ID;
  /** This task's changes to its category's fields. Absent means it uses them as they are. */
  fields?: TaskFields;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export type ProjectStatus = 'active' | 'paused' | 'done';

/**
 * A finite piece of work with an end: a launch, a trip, a thesis. Only the name is required; everything else is
 * there when you want it. Progress, time and health are worked out from the tasks and time linked to it.
 */
export interface Project extends ProjectExtras {
  id: ID;
  name: string;
  status: ProjectStatus;
  /** The first of `categoryIds`, kept so code that reads one category keeps working. */
  categoryId: ID | null;
  notes: string;
  order: number;
  /** Deadline, YYYY-MM-DD. */
  due?: string;
  /** Time budget in minutes. */
  budget?: number;
  doneAt?: number;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export interface Snapshot {
  entries: Record<ID, Entry>;
  categories: Record<ID, Category>;
  prefs: Prefs;
  goals: Record<ID, Goal>;
  reflections: Record<string, Reflection>;
  tasks: Record<ID, Task>;
  projects: Record<ID, Project>;
}

export interface Gap {
  start: number;
  end: number;
}
