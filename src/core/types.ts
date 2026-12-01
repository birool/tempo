// src\core\types.ts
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
  | 'date';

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
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export type FieldValue = string | number | string[] | ChecklistItem[] | [number | null, number | null] | null;
export type FieldData = Record<string, FieldValue>;

export interface Category {
  id: ID;
  name: string;
  /** Index into the 8 category colour tokens (--k0 .. --k7). */
  color: number;
  aliases: string[];
  fields: FieldDef[];
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export type EntrySource = 'timer' | 'manual' | 'capture' | 'gap' | 'sample';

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
}

export interface Gap {
  start: number;
  end: number;
}
