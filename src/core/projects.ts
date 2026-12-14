import { t } from '../i18n';
// src/core/projects.ts
import type { Entry, ID, Project, Task } from './types';
import { DAY, MIN, activeMs } from './time';

/**
 * A project is a name plus whatever you choose to add. What is worth knowing about it (how far along it is, how much
 * time it has taken, whether it is on track) is worked out here from the tasks and time linked to it, never typed in.
 */

export function makeProject(id: ID, name: string, order: number, now: number, extra: Partial<Project> = {}): Project {
  return cleanProject({ id, name, status: 'active', categoryId: null, notes: '', order, createdAt: now, updatedAt: now, ...extra });
}

const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const isHttp = (u: string) => /^https?:\/\//i.test(u);

export function cleanProject(p: Project): Project {
  const {
    due, budget, doneAt,
    outcome, startDate, priority, tags, milestones, links,
    ...rest
  } = p;

  const b = budget && budget > 0
    ? Math.min(100000 * 60, Math.round(budget))
    : undefined;

  const ids = [...new Set(p.categoryIds ?? (p.categoryId ? [p.categoryId] : []))]
    .slice(0, 6);

  return {
    ...rest,
    name: p.name.trim().replace(/\s+/g, ' ').slice(0, 80),
    notes: p.notes.slice(0, 4000),
    categoryIds: ids,
    categoryId: ids[0] ?? null,
    ...(isDay(due) ? { due } : {}),
    ...(b ? { budget: b } : {}),
    ...(p.status === 'done' && doneAt ? { doneAt } : {}),
    ...(outcome?.trim() ? { outcome: outcome.trim().slice(0, 400) } : {}),
    ...(isDay(startDate) ? { startDate } : {}),
    ...(priority !== undefined && priority >= 0 && priority <= 3
      ? { priority }
      : {}),
    ...(tags?.length
      ? { tags: [...new Set(tags.map(tsk => tsk.trim().toLowerCase()).filter(Boolean))].slice(0, 12) }
      : {}),
    ...(milestones?.length
      ? { milestones: milestones.filter(m => m.text.trim()).slice(0, 30) }
      : {}),
    ...(links?.length
      ? { links: links.filter(l => isHttp(l.url.trim())).slice(0, 10) }
      : {}),
  };
}

/** Find the project a typed name means: exact, then the one that starts with it, then the one that contains it. */
export function matchProject(name: string, projects: Project[]): Project | null {
  const q = name.trim().toLowerCase();
  if (!q) return null;
  const live = projects.filter((p) => !p.deleted);
  // Unfinished projects win a tie: you are far more likely to mean the one you are working on.
  const rank = (p: Project) => (p.status === 'done' ? 1 : 0);
  const pick = (list: Project[]) => (list.length === 1 ? list[0] : [...list].sort((a, b) => rank(a) - rank(b) || a.order - b.order)[0] ?? null);
  const exact = live.filter((p) => p.name.toLowerCase() === q);
  if (exact.length) return pick(exact);
  const starts = live.filter((p) => p.name.toLowerCase().startsWith(q));
  if (starts.length) return starts.filter((p) => rank(p) === 0).length === 1 || starts.length === 1 ? pick(starts) : null;
  const has = live.filter((p) => p.name.toLowerCase().includes(q));
  return has.length === 1 ? has[0] : null;
}

/** Who a time entry counts for: the project it was given, or the project of the task it came from. */
export function projectOfEntry(e: Entry, taskProject: Map<ID, ID | undefined>): ID | undefined {
  return e.projectId ?? (e.taskId ? taskProject.get(e.taskId) : undefined);
}

const taskProjects = (tasks: Task[]): Map<ID, ID | undefined> => new Map(tasks.map((tsk) => [tsk.id, tsk.projectId]));

/** Tracked time per project in a period. Time with no project is left out. */
export function timeByProject(entries: Entry[], tasks: Task[], from: number, to: number, now: number): Map<ID, number> {
  const tp = taskProjects(tasks);
  const out = new Map<ID, number>();
  for (const e of entries) {
    if (e.deleted || e.start < from || e.start >= to) continue;
    const id = projectOfEntry(e, tp);
    if (id) out.set(id, (out.get(id) ?? 0) + activeMs(e, now));
  }
  return out;
}

export type Health = 'new' | 'on-track' | 'at-risk' | 'overdue' | 'idle' | 'paused' | 'done';

export interface ProjectStats {
  total: number;
  done: number;
  open: number;
  /** Open tasks planned for a day that has passed. */
  overdue: number;
  /** Open tasks with no day yet. */
  unplanned: number;
  progress: number;
  spent: number;
  /** Time used against the budget, 0 to beyond 1. Null with no budget. */
  budgetUsed: number | null;
  lastActive: number | null;
  /** Whole days until the due day (negative once passed). Null without a due day. */
  daysLeft: number | null;
  health: Health;
  /** The open task to do next: soonest planned first, then those with no day. */
  next: Task | null;
}

const dayMs = (key: string): number => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

export function projectStats(project: Project, tasks: Task[], entries: Entry[], today: string, now: number): ProjectStats {
  const mine = tasks.filter((tsk) => !tsk.deleted && tsk.projectId === project.id);
  const open = mine.filter((tsk) => !tsk.done);
  const done = mine.length - open.length;
  const overdue = open.filter((tsk) => tsk.day !== null && tsk.day < today).length;
  const unplanned = open.filter((tsk) => tsk.day === null).length;

  const tp = taskProjects(tasks);
  let spent = 0;
  let lastActive: number | null = null;
  const touch = (ts: number) => {
    if (lastActive === null || ts > lastActive) lastActive = ts;
  };
  for (const e of entries) {
    if (e.deleted || projectOfEntry(e, tp) !== project.id) continue;
    spent += activeMs(e, now);
    touch(e.end ?? now);
  }
  for (const tsk of mine) if (tsk.doneAt) touch(tsk.doneAt);

  const progress = mine.length ? done / mine.length : 0;
  const daysLeft = project.due ? Math.round((dayMs(project.due) - dayMs(today)) / DAY) : null;
  const next = [...open].sort((a, b) => (a.day === null ? 1 : 0) - (b.day === null ? 1 : 0) || (a.day ?? '').localeCompare(b.day ?? '') || (a.at ?? '99').localeCompare(b.at ?? '99') || a.order - b.order)[0] ?? null;

  let health: Health;
  if (project.status === 'done') health = 'done';
  else if (project.status === 'paused') health = 'paused';
  else if (!mine.length) health = 'new';
  else if (open.length && daysLeft !== null && daysLeft < 0) health = 'overdue';
  else if (open.length && daysLeft !== null && ((daysLeft <= 7 && progress < 0.5) || (daysLeft <= 3 && unplanned > 0) || overdue > 0)) health = 'at-risk';
  else if (open.length && now - (lastActive ?? project.createdAt) > 14 * DAY) health = 'idle';
  else health = 'on-track';

  return {
    total: mine.length, done, open: open.length, overdue, unplanned, progress, spent,
    budgetUsed: project.budget ? spent / MIN / project.budget : null,
    lastActive, daysLeft, health, next,
  };
}

export const HEALTH_LABEL: Record<Health, string> = {
  get new() { return t('Just started'); },
  get ['on-track']() { return t('On track'); },
  get ['at-risk']() { return t('At risk'); },
  get overdue() { return t('Overdue'); },
  get idle() { return t('Gone quiet'); },
  get paused() { return t('Paused'); },
  get done() { return t('Done'); },
};

/** Projects in the order you want to see them: unfinished by pin, then paused, then done (most recently finished first). */
export function sortProjects(projects: Project[]): Project[] {
  const rank = (p: Project) => (p.status === 'active' ? 0 : p.status === 'paused' ? 1 : 2);
  return projects
    .filter((p) => !p.deleted)
    .sort((a, b) => rank(a) - rank(b) || (a.status === 'done' ? (b.doneAt ?? 0) - (a.doneAt ?? 0) : a.order - b.order || a.createdAt - b.createdAt));
}
