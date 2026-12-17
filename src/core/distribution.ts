import { activitiesInPeriod, type ActivityIdentity } from './activityintel';
import { projectOfEntry } from './projects';
import { MIN, activeMs, entriesInRange, startOfDay } from './time';
import type { Entry, ID, Project, Task } from './types';

/**
 * How a period's waking time divides, by category, activity, project or task, with a way down from each row to the
 * sessions behind it. Every grouping adds up to the same waking total: what does not belong to any project or task is
 * shown as its own row instead of disappearing. Pure.
 */

export type GroupBy = 'category' | 'activity' | 'project' | 'task';

export interface DistRow {
  key: string;
  kind: 'category' | 'activity' | 'project' | 'task' | 'none';
  label: string;
  categoryId: ID | null;
  ms: number;
  sessions: number;
  days: number;
  /** Share of the waking time of the period. */
  share: number;
  /** The sessions behind the row, newest first. */
  entries: Entry[];
  /** One level further down (the activities of a category). */
  children: DistRow[];
  activityKey?: string;
  projectId?: ID;
  taskId?: ID;
}

export interface DistributionInput {
  entries: Entry[];
  tasks: Task[];
  projects: Project[];
  from: number;
  to: number;
  now: number;
  isRest: (e: Entry) => boolean;
  resolve: (e: Entry) => ActivityIdentity | null;
  /** Names of categories, for rows and for the label of an activity's category. */
  categoryName: (id: ID | null) => string;
  /** Labels for the rows that mean "nothing here". */
  labels: { noProject: string; noTask: string; untitled: string };
}

interface Acc {
  row: DistRow;
  daySet: Set<number>;
}

const make = (key: string, kind: DistRow['kind'], label: string, categoryId: ID | null, extra: Partial<DistRow> = {}): Acc => ({
  row: { key, kind, label, categoryId, ms: 0, sessions: 0, days: 0, share: 0, entries: [], children: [], ...extra },
  daySet: new Set<number>(),
});

function finish(list: Iterable<Acc>, awake: number): DistRow[] {
  return [...list]
    .map(({ row, daySet }) => ({ ...row, days: daySet.size, share: awake > 0 ? row.ms / awake : 0, entries: row.entries.sort((a, b) => b.start - a.start) }))
    .filter((r) => r.ms > 0)
    .sort((a, b) => b.ms - a.ms);
}

export function distribution(by: GroupBy, input: DistributionInput): { rows: DistRow[]; awake: number } {
  const { from, to, now } = input;
  const list = entriesInRange(input.entries, from, to, now).filter((e) => !input.isRest(e) && activeMs(e, now, from, to) > 0);
  const awake = list.reduce((n, e) => n + activeMs(e, now, from, to), 0);
  const taskById = new Map(input.tasks.map((x) => [x.id, x]));
  const taskProject = new Map(input.tasks.map((x) => [x.id, x.projectId]));
  const projectById = new Map(input.projects.map((p) => [p.id, p]));
  const acc = new Map<string, Acc>();
  const add = (a: Acc, e: Entry): void => {
    a.row.ms += activeMs(e, now, from, to);
    a.row.sessions++;
    a.row.entries.push(e);
    a.daySet.add(startOfDay(Math.max(e.start, from)));
  };

  if (by === 'category') {
    for (const e of list) {
      const key = e.categoryId ?? 'none';
      const a = acc.get(key) ?? make(key, e.categoryId ? 'category' : 'none', input.categoryName(e.categoryId), e.categoryId);
      add(a, e);
      acc.set(key, a);
    }
    const rows = finish(acc.values(), awake);
    const acts = activitiesInPeriod(input.entries, from, to, now, input.resolve, input.isRest);
    for (const r of rows) {
      const inCat = acts.filter((x) => (x.categoryId ?? null) === r.categoryId);
      // Sessions in this category whose title names no activity are kept together so the children add up.
      const named = new Set(inCat.flatMap((x) => x.entries.map((e) => e.id)));
      const loose = r.entries.filter((e) => !named.has(e.id));
      r.children = inCat.map((x) => ({
        key: x.key, kind: 'activity' as const, label: x.name, categoryId: x.categoryId, ms: x.ms, sessions: x.sessions, days: x.days,
        share: awake > 0 ? x.ms / awake : 0, entries: [...x.entries].sort((a, b) => b.start - a.start), children: [], activityKey: x.key,
      }));
      if (loose.length) {
        const ms = loose.reduce((n, e) => n + activeMs(e, now, from, to), 0);
        r.children.push({ key: `${r.key}:untitled`, kind: 'none', label: input.labels.untitled, categoryId: r.categoryId, ms, sessions: loose.length, days: new Set(loose.map((e) => startOfDay(e.start))).size, share: awake > 0 ? ms / awake : 0, entries: loose, children: [] });
      }
      r.children.sort((a, b) => b.ms - a.ms);
    }
    return { rows, awake };
  }

  if (by === 'activity') {
    const loose: Entry[] = [];
    for (const e of list) {
      const id = input.resolve(e);
      if (!id) { loose.push(e); continue; }
      const a = acc.get(id.key) ?? make(id.key, 'activity', id.name, id.categoryId, { activityKey: id.key });
      add(a, e);
      acc.set(id.key, a);
    }
    if (loose.length) {
      const a = make('untitled', 'none', input.labels.untitled, null);
      for (const e of loose) add(a, e);
      acc.set('untitled', a);
    }
    return { rows: finish(acc.values(), awake), awake };
  }

  if (by === 'project') {
    for (const e of list) {
      const pid = projectOfEntry(e, taskProject);
      const p = pid ? projectById.get(pid) : undefined;
      const key = p ? p.id : 'none';
      const a = acc.get(key) ?? (p ? make(key, 'project', p.name, p.categoryId, { projectId: p.id }) : make('none', 'none', input.labels.noProject, null));
      add(a, e);
      acc.set(key, a);
    }
    return { rows: finish(acc.values(), awake), awake };
  }

  for (const e of list) {
    const tsk = e.taskId ? taskById.get(e.taskId) : undefined;
    const key = tsk ? tsk.id : 'none';
    const a = acc.get(key) ?? (tsk ? make(key, 'task', tsk.title, tsk.categoryId, { taskId: tsk.id }) : make('none', 'none', input.labels.noTask, null));
    add(a, e);
    acc.set(key, a);
  }
  return { rows: finish(acc.values(), awake), awake };
}

/** Whether a grouping says anything: with every session in the single "nothing" row it would only repeat the total. */
export const isInformative = (rows: DistRow[]): boolean => rows.some((r) => r.kind !== 'none');

/** The sessions of a period shown as plain rows, longest first, for "see the sessions". */
export function longestSessions(entries: Entry[], from: number, to: number, now: number, isRest: (e: Entry) => boolean, n = 8): Entry[] {
  return entriesInRange(entries, from, to, now)
    .filter((e) => !isRest(e) && activeMs(e, now, from, to) >= MIN)
    .sort((a, b) => activeMs(b, now, from, to) - activeMs(a, now, from, to))
    .slice(0, n);
}

