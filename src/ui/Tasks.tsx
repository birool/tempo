import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  addTask, carryOver, completeTask, deleteTask, moveTask, nudgeTask, placeTask, saveTaskEdit, startTask, stopTimer, toggleSubtask,
} from '../actions';
import { store } from '../app';
import { newId } from '../core/state';
import {
  addDaysKey, fmtEstimate, fmtPlanDay, isDayKey, makeTask, overdueTasks, parseMinutes, parseTask, PRIORITY_LABEL, REPEAT_LABEL,
  spentByTask, subtaskProgress, todayKey, tomorrowKey,
} from '../core/tasks';
import { MIN, fmtDuration } from '../core/time';
import type { Repeat, Task, TaskPriority } from '../core/types';
import { TagInput } from './ComboInput';
import { useModal } from './dialog';
import { catColor, plural } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

/* ---------- one task ---------- */

/** The task being dragged. Held outside any one list so a task can be dropped onto a different list. */
let dragged: string | null = null;

interface RowProps {
  task: Task;
  /** The open tasks of the list this row is in, in order: what Up and Down move within. */
  list: Task[];
  index: number;
  spent: number;
  tracking: boolean;
  /** Where the arrow button sends the task. */
  moveTo?: { key: string | null; label: string };
  readonly?: boolean;
  dropMark: '' | 'before' | 'after';
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
}

function TaskRow({ task, list, index, spent, tracking, moveTo, readonly, dropMark, onDragStart, onDragEnd, onDragOver }: RowProps) {
  const [steps, setSteps] = useState(false);
  const cat = store.category(task.categoryId);
  const sub = subtaskProgress(task);
  const est = task.estimate;
  const showTime = spent >= MIN || tracking;
  const overEstimate = !!est && spent > est * MIN;

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey || readonly || task.done || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    nudgeTask(list, task.id, e.key === 'ArrowUp' ? -1 : 1);
    // Moving the row can drop focus in some browsers, so put it back.
    window.requestAnimationFrame(() => document.getElementById(`task-main-${task.id}`)?.focus());
  };

  return (
    <li
      class={`task${task.done ? ' done' : ''}${tracking ? ' tracking' : ''}${dropMark ? ` drop-${dropMark}` : ''}`}
      draggable={!readonly && !task.done}
      onDragStart={(e: DragEvent) => {
        dragged = task.id;
        e.dataTransfer?.setData('text/plain', task.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={() => {
        dragged = null;
        onDragEnd();
      }}
      onDragOver={onDragOver}
    >
      <div class="task-line">
        <button
          type="button" class="tcheck" role="checkbox" aria-checked={task.done}
          aria-label={`${task.done ? 'Reopen' : 'Mark done'}: ${task.title}`} onClick={() => completeTask(task.id)}
        >
          {task.done && <Icon name="check" size={13} />}
        </button>
        <button type="button" class="task-main" id={`task-main-${task.id}`} onClick={() => ui.openTask(task.id)} onKeyDown={onKeyDown}>
          <span class="task-title">{task.title}</span>
          <span class="task-meta">
            {cat && (
              <span class="tm"><span class="swatch" style={{ background: catColor(cat) }} />{cat.name}</span>
            )}
            {task.priority > 0 && (
              <span class={`tm pri p${task.priority}`}><Icon name="flag" size={12} />{PRIORITY_LABEL[task.priority]}</span>
            )}
            {(showTime || est) && (
              <span class={`tm${overEstimate ? ' over' : ''}${tracking ? ' live' : ''}`}>
                <Icon name="clock" size={12} />
                {showTime ? fmtDuration(spent) : ''}{showTime && est ? ' of ' : ''}{est ? fmtEstimate(est) : ''}
              </span>
            )}
            {task.repeat && <span class="tm" title={REPEAT_LABEL[task.repeat]}><Icon name="repeat" size={12} />{REPEAT_LABEL[task.repeat].replace('Every ', '')}</span>}
            {!!task.carried && task.carried > 0 && !task.done && (
              <span class={`tm${task.carried >= 3 ? ' stale' : ''}`} title="Moved to a later day">Carried {task.carried}×</span>
            )}
            {task.tags.slice(0, 3).map((t) => <span class="tm tag" key={t}>#{t}</span>)}
          </span>
        </button>
        {sub.total > 0 && (
          <button type="button" class="tm-steps" aria-expanded={steps} aria-label={`${sub.done} of ${plural(sub.total, 'step')} done. ${steps ? 'Hide' : 'Show'} steps`} onClick={() => setSteps(!steps)}>
            {sub.done}/{sub.total}
          </button>
        )}
        {!readonly && !task.done && (
          <span class="task-actions">
            <button type="button" class="mini hov" aria-label="Move up" title="Move up (Alt ↑)" disabled={index === 0} onClick={() => nudgeTask(list, task.id, -1)}><Icon name="up" size={14} /></button>
            <button type="button" class="mini hov" aria-label="Move down" title="Move down (Alt ↓)" disabled={index === list.length - 1} onClick={() => nudgeTask(list, task.id, 1)}><Icon name="down" size={14} /></button>
            {moveTo && (
              <button type="button" class="mini hov hide-xs" aria-label={`Move to ${moveTo.label}`} title={`Move to ${moveTo.label}`} onClick={() => moveTask(task.id, moveTo.key)}><Icon name="right" size={14} /></button>
            )}
            {tracking ? (
              <button type="button" class="icon-btn stop sm" aria-label={`Stop timer for ${task.title}`} title="Stop and save" onClick={() => stopTimer()}><Icon name="stop" size={12} /></button>
            ) : (
              <button type="button" class="icon-btn play sm" aria-label={`Start timer for ${task.title}`} title="Start a timer for this" onClick={() => startTask(task)}><Icon name="play" size={12} /></button>
            )}
          </span>
        )}
      </div>
      {steps && sub.total > 0 && (
        <ul class="task-steps">
          {task.subtasks.map((s) => (
            <li key={s.id}>
              <label class="check-inline">
                <input type="checkbox" checked={s.done} onChange={() => toggleSubtask(task.id, s.id)} />
                <span class={s.done ? 'done' : ''}>{s.text}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/* ---------- a list of tasks: ordered, draggable between lists ---------- */

export function TaskList({ day, tasks, moveTo, readonly, empty }: {
  day: string | null;
  tasks: Task[];
  moveTo?: { key: string | null; label: string };
  readonly?: boolean;
  empty?: ComponentChildren;
}) {
  const s = useData();
  const now = useNow(30_000);
  const spent = useMemo(() => spentByTask(s.entries(), now), [s.getVersion(), Math.floor(now / MIN)]);
  const trackedId = s.running()?.taskId;
  const { reorder } = useUi();
  const [over, setOver] = useState<number | null>(null);
  const [from, setFrom] = useState<string | null>(null);

  const reset = () => {
    setOver(null);
    setFrom(null);
  };

  return (
    <div
      class={`task-list${from ? ' dragging' : ''}${reorder && !readonly ? ' reordering' : ''}`}
      onDragOver={(e: DragEvent) => {
        if (readonly || !dragged) return;
        e.preventDefault();
        setOver((cur) => (cur === null ? tasks.length : cur));
      }}
      onDragLeave={(e: DragEvent) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !(e.currentTarget as HTMLElement).contains(next)) setOver(null);
      }}
      onDrop={(e: DragEvent) => {
        if (readonly || !dragged) return;
        e.preventDefault();
        const id = dragged;
        const at = over ?? tasks.length;
        dragged = null;
        reset();
        placeTask(id, day, at);
      }}
    >
      <ul class="tasks">
        {tasks.map((t, i) => (
          <TaskRow
            key={t.id} task={t} list={tasks} index={i} spent={spent.get(t.id) ?? 0} tracking={trackedId === t.id}
            moveTo={moveTo} readonly={readonly}
            dropMark={over === i ? 'before' : over === tasks.length && i === tasks.length - 1 ? 'after' : ''}
            onDragStart={() => setFrom(t.id)} onDragEnd={reset}
            onDragOver={(e: DragEvent) => {
              if (readonly || !dragged) return;
              e.preventDefault();
              e.stopPropagation();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setOver(e.clientY < r.top + r.height / 2 ? i : i + 1);
            }}
          />
        ))}
      </ul>
      {!tasks.length && empty}
    </div>
  );
}

/* ---------- adding a task in one line ---------- */

export function QuickAdd({ day, placeholder, label, focusEvent, compact }: {
  /** The day this list is for. Text like "friday" in the line overrides it. */
  day: string | null;
  placeholder?: string;
  label: string;
  /** Listen for this window event and focus the field (the keyboard shortcut). */
  focusEvent?: boolean;
  compact?: boolean;
}) {
  const s = useData();
  const now = useNow(60_000);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const parsed = useMemo(() => parseTask(text, s.categories(), now, day), [text, day, s.getVersion(), Math.floor(now / MIN)]);
  const cat = s.category(parsed.categoryId);

  useEffect(() => {
    if (!focusEvent) return;
    const on = () => input.current?.focus();
    window.addEventListener('tempo:focus-task', on);
    return () => window.removeEventListener('tempo:focus-task', on);
  }, [focusEvent]);

  const submit = () => {
    if (!parsed.title) return;
    const t = addTask({
      title: parsed.title, categoryId: parsed.categoryId, tags: parsed.tags, day: parsed.day, estimate: parsed.estimate,
      priority: parsed.priority, repeat: parsed.repeat,
    });
    if (!t) return;
    setText('');
    if (parsed.day !== day) ui.toast(`Added to ${fmtPlanDay(parsed.day, Date.now())}`);
  };

  const chips: string[] = [];
  if (parsed.estimate) chips.push(fmtEstimate(parsed.estimate));
  if (parsed.priority) chips.push(PRIORITY_LABEL[parsed.priority]);
  if (cat) chips.push(cat.name);
  if (parsed.tags.length) chips.push(parsed.tags.map((t) => `#${t}`).join(' '));
  if (parsed.repeat) chips.push(REPEAT_LABEL[parsed.repeat].toLowerCase());

  return (
    <div class={`qa${compact ? ' compact' : ''}`}>
      <div class="qa-row">
        <Icon name="plus" size={16} />
        <input
          ref={input} class="qa-input" type="text" maxLength={200} autocomplete="off" aria-label={label} value={text}
          placeholder={placeholder ?? 'Add a task'} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape' && text) {
              e.preventDefault();
              setText('');
            }
          }}
        />
        {text.trim() && (
          <button type="button" class="btn sm primary" disabled={!parsed.title} onClick={submit}>Add <kbd class="on-accent">↵</kbd></button>
        )}
      </div>
      {!text.trim() && focused && (
        <p class="qa-hint">Try “call dentist tomorrow 30m !high #health”. Add a day, a length, !priority, #tag or @category.</p>
      )}
      {text.trim() && parsed.title && (
        <div class="qa-preview" aria-live="polite">
          <span class="qa-chip day"><Icon name="today" size={12} />{fmtPlanDay(parsed.day, now)}</span>
          {chips.map((c) => <span class="qa-chip" key={c}>{c}</span>)}
        </div>
      )}
    </div>
  );
}

/* ---------- unfinished from earlier ---------- */

/** Offers to deal with tasks left on days that have passed. Nothing moves until the person chooses. */
export function Rollover() {
  const s = useData();
  const now = useNow(60_000);
  const late = overdueTasks(s.tasks(), todayKey(now));
  if (!late.length) return null;
  const ids = late.map((t) => t.id);
  const names = late.slice(0, 2).map((t) => t.title);
  const more = late.length - names.length;
  return (
    <div class="banner rollover" role="group" aria-label="Unfinished tasks from earlier">
      <span>
        <Icon name="alert" size={16} />
        <span class="away-text">
          <strong>{plural(late.length, 'task')} left over from earlier</strong>
          <span class="ro-names">{names.join(', ')}{more > 0 ? ` and ${more} more` : ''}</span>
        </span>
      </span>
      <span class="away-actions">
        <button type="button" class="btn sm" onClick={() => carryOver(ids, todayKey(Date.now()))}>Today</button>
        <button type="button" class="btn sm" onClick={() => carryOver(ids, tomorrowKey(Date.now()))}>Tomorrow</button>
        <button type="button" class="btn sm ghost" onClick={() => carryOver(ids, null)}>To inbox</button>
      </span>
    </div>
  );
}

/* ---------- what a running timer is for ---------- */

export function LinkedTask({ taskId }: { taskId: string | undefined }) {
  const s = useData();
  const t = taskId ? s.snap.tasks?.[taskId] : undefined;
  if (!t || t.deleted) return null;
  return (
    <div class="linked-task">
      <Icon name="plan" size={14} />
      <span class="lt-text">For <strong>{t.title}</strong></span>
      {!t.done && <button type="button" class="link-btn" onClick={() => completeTask(t.id)}>Mark done</button>}
      <button type="button" class="link-btn" onClick={() => ui.openTask(t.id)}>Open</button>
    </div>
  );
}

/* ---------- the editor ---------- */

export function TaskEditor() {
  const { taskEditor } = useUi();
  if (!taskEditor) return null;
  return <TaskDialog key={taskEditor.id} target={taskEditor} />;
}

const ESTIMATES = [15, 30, 45, 60, 90, 120];

function TaskDialog({ target }: { target: { id: string; preset?: Partial<Task> } }) {
  const s = useData();
  const now = useNow(60_000);
  const close = () => ui.set({ taskEditor: null });
  const m = useModal(close);
  const existing = target.id === 'new' ? undefined : s.snap.tasks?.[target.id];
  const [t, setT] = useState<Task>(() => existing ?? { ...makeTask('task-' + newId(), { title: '' }, 0, Date.now()), ...target.preset });
  const [estText, setEstText] = useState(() => (t.estimate ? fmtEstimate(t.estimate) : ''));
  const [stepText, setStepText] = useState('');
  const [error, setError] = useState('');
  const patch = (p: Partial<Task>) => setT((x) => ({ ...x, ...p }));
  const cats = [...s.categories()].sort((a, b) => a.name.localeCompare(b.name));
  const today = todayKey(now);
  const tomorrow = tomorrowKey(now);
  const nextMonday = (() => {
    let k = addDaysKey(today, 1);
    while (new Date(k + 'T00:00:00').getDay() !== 1) k = addDaysKey(k, 1);
    return k;
  })();
  const spent = existing ? spentByTask(s.entries(), now).get(existing.id) ?? 0 : 0;
  const sessions = existing ? s.entries().filter((e) => e.taskId === existing.id).length : 0;

  const setEstimateText = (text: string) => {
    setEstText(text);
    patch({ estimate: parseMinutes(text) });
  };

  const addStep = () => {
    const text = stepText.trim().slice(0, 120);
    if (!text) return;
    patch({ subtasks: [...t.subtasks, { id: newId(), text, done: false }] });
    setStepText('');
  };

  const save = () => {
    if (!t.title.trim()) return setError('Give the task a name.');
    if (estText.trim() && parseMinutes(estText) === null) return setError('Estimate looks like 45m or 1h 30m.');
    const pending = stepText.trim() ? [...t.subtasks, { id: newId(), text: stepText.trim(), done: false }] : t.subtasks;
    saveTaskEdit({ ...t, subtasks: pending });
    ui.toast(existing ? 'Task saved' : `Added to ${fmtPlanDay(t.day, Date.now())}`);
    close();
  };

  const remove = () => {
    if (!existing) return;
    close();
    deleteTask(existing.id);
  };

  const dayButtons: { key: string | null; label: string }[] = [
    { key: today, label: 'Today' },
    { key: tomorrow, label: 'Tomorrow' },
    { key: nextMonday, label: 'Next Monday' },
    { key: null, label: 'Inbox' },
  ];

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="task-dlg-title">
      <form class="dlg" noValidate onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}>
        <header class="dlg-head">
          <h2 id="task-dlg-title">{existing ? 'Edit task' : 'New task'}</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </header>

        <div class="field">
          <label for="task-title">Task</label>
          <input id="task-title" class="ctl" type="text" maxLength={160} autocomplete="off" autoFocus value={t.title} placeholder="What needs doing?" onInput={(e) => patch({ title: e.currentTarget.value })} />
        </div>

        <div class="field">
          <label id="task-day-l">When</label>
          <div class="seg" role="group" aria-labelledby="task-day-l">
            {dayButtons.map((d) => (
              <button key={d.label} type="button" class={`seg-btn${t.day === d.key ? ' on' : ''}`} aria-pressed={t.day === d.key} onClick={() => patch({ day: d.key })}>{d.label}</button>
            ))}
            <input class="ctl date-ctl" type="date" aria-label="Pick a date" value={t.day ?? ''} onInput={(e) => patch({ day: isDayKey(e.currentTarget.value) ? e.currentTarget.value : null })} />
          </div>
        </div>

        <div class="field">
          <label for="task-est">How long <span class="opt-note">optional</span></label>
          <div class="seg">
            {ESTIMATES.map((min) => (
              <button key={min} type="button" class={`seg-btn${t.estimate === min ? ' on' : ''}`} aria-pressed={t.estimate === min} onClick={() => setEstimateText(t.estimate === min ? '' : fmtEstimate(min))}>{fmtEstimate(min)}</button>
            ))}
            <input id="task-est" class="ctl est-ctl" type="text" inputMode="text" autocomplete="off" placeholder="Other, e.g. 1h 20m" value={estText} onInput={(e) => setEstimateText(e.currentTarget.value)} />
          </div>
          {existing && spent >= MIN && <p class="hint">{fmtDuration(spent)} tracked so far across {plural(sessions, 'session')}.</p>}
        </div>

        <div class="grid2">
          <div class="field">
            <label id="task-pri-l">Priority</label>
            <div class="seg" role="group" aria-labelledby="task-pri-l">
              {([0, 1, 2] as TaskPriority[]).map((p) => (
                <button key={p} type="button" class={`seg-btn${t.priority === p ? ' on' : ''}`} aria-pressed={t.priority === p} onClick={() => patch({ priority: p })}>{p === 0 ? 'None' : PRIORITY_LABEL[p]}</button>
              ))}
            </div>
          </div>
          <div class="field">
            <label for="task-cat">Category</label>
            <select id="task-cat" class="ctl select-ctl" value={t.categoryId ?? ''} onChange={(e) => patch({ categoryId: e.currentTarget.value || null })}>
              <option value="">None</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>

        <div class="field">
          <label for="task-steps">Steps <span class="opt-note">optional</span></label>
          <ul class="ms-list">
            {t.subtasks.map((x) => (
              <li key={x.id}>
                <label class="check-inline">
                  <input type="checkbox" checked={x.done} onChange={() => patch({ subtasks: t.subtasks.map((y) => (y.id === x.id ? { ...y, done: !y.done } : y)) })} />
                  <span class={x.done ? 'done' : ''}>{x.text}</span>
                </label>
                <button type="button" class="mini" aria-label={`Remove ${x.text}`} onClick={() => patch({ subtasks: t.subtasks.filter((y) => y.id !== x.id) })}><Icon name="x" size={14} /></button>
              </li>
            ))}
          </ul>
          <input id="task-steps" class="ctl" type="text" maxLength={120} autocomplete="off" value={stepText} placeholder="Add a step and press Enter" onInput={(e) => setStepText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addStep(); } }} />
        </div>

        <div class="grid2">
          <div class="field">
            <label for="task-repeat">Repeat</label>
            <select id="task-repeat" class="ctl select-ctl" value={t.repeat ?? ''} onChange={(e) => {
              const v = e.currentTarget.value as Repeat | '';
              setT((x) => {
                const { repeat: _drop, ...rest } = x;
                void _drop;
                return v ? { ...rest, repeat: v, day: x.day ?? today } : rest;
              });
            }}>
              <option value="">Doesn’t repeat</option>
              {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
            </select>
          </div>
          <div class="field">
            <TagInput id="task-tags" tags={t.tags} onChange={(tags) => patch({ tags })} />
          </div>
        </div>

        <div class="field">
          <label for="task-notes">Notes <span class="opt-note">optional</span></label>
          <textarea id="task-notes" class="ctl" rows={3} maxLength={4000} value={t.notes} placeholder="Links, context, what “done” looks like" onInput={(e) => patch({ notes: e.currentTarget.value })} />
        </div>

        {existing && (
          <label class="check-inline"><input type="checkbox" checked={t.done} onChange={(e) => patch({ done: e.currentTarget.checked, doneAt: e.currentTarget.checked ? Date.now() : undefined })} /> Mark this task as done</label>
        )}

        {error && <p class="err" role="alert">{error}</p>}

        <footer class="dlg-foot">
          {existing && <button type="button" class="btn danger" onClick={remove}><Icon name="trash" size={15} /> Delete</button>}
          <span class="spacer" />
          <button type="button" class="btn ghost" onClick={close}>Cancel</button>
          <button type="submit" class="btn primary">{existing ? 'Save task' : 'Add task'} <kbd class="on-accent">{MOD} ↵</kbd></button>
        </footer>
      </form>
    </dialog>
  );
}
