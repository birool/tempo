import type { Entry, FieldData, Goal, ID, Task } from '../core/types';
import { addDays, startOfDay } from '../core/time';
import { dayKey } from '../core/tasks';

/** View state that is not data: which screen, which day, which dialog. Never persisted to the cloud. */

export type View = 'today' | 'plan' | 'log' | 'insights';

export interface SheetDraft {
  start: number;
  end: number;
  title?: string;
  categoryId?: ID | null;
  data?: FieldData;
  tags?: string[];
  /** Offer suggestions for what fills this window. */
  gap?: boolean;
}

export type Sheet = { mode: 'edit'; id: ID } | { mode: 'new'; draft: SheetDraft };

export interface Toast {
  key: number;
  message: string;
  action?: { label: string; run: () => void };
  /** A second choice beside the first (for example "Mark done" next to "Undo"). */
  extra?: { label: string; run: () => void };
}

export interface UiState {
  view: View;
  day: number;
  palette: boolean;
  sheet: Sheet | null;
  focus: boolean;
  shortcuts: boolean;
  /** The category editor: which category to show first (`new` starts a blank one). */
  catEditor: { id: ID | 'new'; name?: string } | null;
  goalEditor: { id: ID | 'new'; preset?: Partial<Goal> } | null;
  /** The task editor: which task to show (`new` starts a blank one, optionally pre-filled). */
  taskEditor: { id: ID | 'new'; preset?: Partial<Task> } | null;
  /** The day the Plan screen is showing, as YYYY-MM-DD. Starts on tomorrow: plan one day ahead. */
  planDay: string;
  /** Phones can't hover, so rearranging the plan is a mode: while it is on, tasks show up and down arrows. */
  reorder: boolean;
  /** Which period the Insights screen shows. */
  report: { mode: 'week' | 'day'; anchor: number };
  toast: Toast | null;
  dark: boolean;
}

type Listener = () => void;

class UiStore {
  state: UiState = {
    view: 'today', day: startOfDay(Date.now()), palette: false, sheet: null, focus: false, shortcuts: false, catEditor: null, goalEditor: null, taskEditor: null, planDay: dayKey(addDays(Date.now(), 1)), reorder: false, report: { mode: 'week', anchor: Date.now() }, toast: null, dark: false,
  };
  private listeners = new Set<Listener>();
  private toastTimer = 0;
  private toastKey = 0;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  set(patch: Partial<UiState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  toast(message: string, action?: Toast['action'], ms = 5000, extra?: Toast['extra']): void {
    window.clearTimeout(this.toastTimer);
    this.set({ toast: { key: ++this.toastKey, message, action, extra } });
    this.toastTimer = window.setTimeout(() => this.dismissToast(), action ? Math.max(ms, 6500) : ms);
  }

  dismissToast(): void {
    window.clearTimeout(this.toastTimer);
    if (this.state.toast) this.set({ toast: null });
  }

  openEntry(e: Pick<Entry, 'id'>): void {
    this.set({ sheet: { mode: 'edit', id: e.id } });
  }
  openNew(draft: SheetDraft): void {
    this.set({ sheet: { mode: 'new', draft } });
  }
  openCategories(id: ID | 'new' = 'new', name?: string): void {
    this.set({ catEditor: { id, name }, palette: false });
  }
  openGoal(id: ID | 'new' = 'new', preset?: Partial<Goal>): void {
    this.set({ goalEditor: { id, preset }, palette: false });
  }
  openTask(id: ID | 'new' = 'new', preset?: Partial<Task>): void {
    this.set({ taskEditor: { id, preset }, palette: false });
  }
  closeSheet(): void {
    this.set({ sheet: null });
  }
}

export const ui = new UiStore();
