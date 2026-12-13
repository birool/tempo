import { T, t, tn } from '../i18n';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  addTask, carryOver, completeTask, deleteTask, moveTask, nudgeTask, placeTask, saveTaskEdit, startTask, stopTimer, toggleSubtask,
} from '../actions';
import { store } from '../app';
import { newId } from '../core/state';
import {
  addDaysKey, fmtClock, fmtEstimate, fmtPlanDay, isDayKey, makeTask, overdueTasks, parseMinutes, parseTask, PRIORITY_LABEL, REPEAT_LABEL,
  spentByTask, subtaskProgress, taskHint, todayKey, tomorrowKey,
} from '../core/tasks';
import { MIN, fmtDuration } from '../core/time';
import type { Repeat, Task, TaskPriority } from '../core/types';
import { TagInput } from './ComboInput';
import { useModal } from './dialog';
import { catColor } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ProjectCombo } from './ProjectCombo';
import { TaskFieldsEditor } from './TaskFieldsEditor';
import { tidyTaskFields } from '../core/fields';
import { MOD } from './TimerCard';
import { useSwipe } from './swipe';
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
  /** Not a sequence you arrange (a project's tasks span many days): no dragging or arrows. */
  flat?: boolean;
  /** Show which day the task is planned for. */
  showDay?: boolean;
  /** Leave out the project chip, because the whole list is one project. */
  hideProject?: boolean;
  dropMark: '' | 'before' | 'after';
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
}

function TaskRow({ task, list, index, spent, tracking, moveTo, readonly, flat, showDay, hideProject, dropMark, onDragStart, onDragEnd, onDragOver }: RowProps) {
  const [steps, setSteps] = useState(false);
  const cat = store.category(task.categoryId);
  const project = hideProject ? undefined : store.project(task.projectId);
  const sub = subtaskProgress(task);
  const est = task.estimate;
  const showTime = spent >= MIN || tracking;
  const overEstimate = !!est && spent > est * MIN;
  // Phones: swipe right to tick it off, left to move it on. The buttons do the same for everyone else.
  const canMove = !!moveTo && moveTo.key !== task.day && !readonly && !task.done;
  const sw = useSwipe(
    !readonly && !task.done ? () => { completeTask(task.id); ui.toast(t('Marked done'), { label: t('Undo'), run: () => completeTask(task.id) }); } : undefined,
    canMove ? () => moveTask(task.id, (moveTo as NonNullable<typeof moveTo>).key) : undefined,
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey || readonly || flat || task.done || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    nudgeTask(list, task.id, e.key === 'ArrowUp' ? -1 : 1);
    // Moving the row can drop focus in some browsers, so put it back.
    window.requestAnimationFrame(() => document.getElementById(`task-main-${task.id}`)?.focus());
  };

  return (
    <li
      class={`task${sw.active ? ' swiping-row' : ''}${task.done ? ' done' : ''}${tracking ? ' tracking' : ''}${dropMark ? ` drop-${dropMark}` : ''}`}
      draggable={!readonly && !flat && !task.done}
      {...sw.bind}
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
      {sw.active && (
        <>
          <span class={`swipe-hint r${sw.ready === 'right' ? ' ready' : ''}`} aria-hidden="true"><Icon name="check" size={14} /> {t('Done')}</span>
          {canMove && <span class={`swipe-hint l${sw.ready === 'left' ? ' ready' : ''}`} aria-hidden="true">{(moveTo as NonNullable<typeof moveTo>).label} <Icon name="right" size={14} /></span>}
        </>
      )}
      <div class={`task-line${sw.active ? ' swiping' : ''}`} style={sw.active ? { transform: `translateX(${sw.dx}px)` } : undefined}>
        <button
          type="button" class="tcheck" role="checkbox" aria-checked={task.done}
          aria-label={(task.done ? t('Reopen: {title}', { title: task.title }) : t('Mark done: {title}', { title: task.title }))} onClick={() => completeTask(task.id)}
        >
          {task.done && <Icon name="check" size={13} />}
        </button>
        <button type="button" class="task-main" id={`task-main-${task.id}`} onClick={() => ui.openTask(task.id)} onKeyDown={onKeyDown}>
          <span class="task-title">{task.title}</span>
          <span class="task-meta">
            {showDay && <span class={`tm day${task.day ? '' : ' none'}`}>{task.day ? fmtPlanDay(task.day, Date.now()) : t('No day')}</span>}
            {task.at && <span class="tm time">{fmtClock(task.at)}</span>}
            {project && <span class="tm proj"><Icon name="folder" size={12} />{project.name}</span>}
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
              <span class={`tm${task.carried >= 3 ? ' stale' : ''}`} title={t('Moved to a later day')}>{t('Carried {carried}×', { carried: task.carried })}</span>
            )}
            {task.tags.slice(0, 3).map((tsk) => <span class="tm tag" key={tsk}>#{tsk}</span>)}
          </span>
        </button>
        {sub.total > 0 && (
          <button type="button" class="tm-steps" aria-expanded={steps} aria-label={(steps ? tn(sub.total, '{done} of {n} step done. Hide steps', '{done} of {n} steps done. Hide steps', { done: sub.done }) : tn(sub.total, '{done} of {n} step done. Show steps', '{done} of {n} steps done. Show steps', { done: sub.done }))} onClick={() => setSteps(!steps)}>
            {sub.done}/{sub.total}
          </button>
        )}
        {!readonly && !task.done && (
          <span class="task-actions">
            {!flat && <button type="button" class="mini hov" aria-label={t('Move up')} title={t('Move up (Alt ↑)')} disabled={index === 0} onClick={() => nudgeTask(list, task.id, -1)}><Icon name="up" size={14} /></button>}
            {!flat && <button type="button" class="mini hov" aria-label={t('Move down')} title={t('Move down (Alt ↓)')} disabled={index === list.length - 1} onClick={() => nudgeTask(list, task.id, 1)}><Icon name="down" size={14} /></button>}
            {moveTo && moveTo.key !== task.day && (
              <button type="button" class="mini hov hide-xs" aria-label={t('Move to {label}', { label: moveTo.label })} title={t('Move to {label}', { label: moveTo.label })} onClick={() => moveTask(task.id, moveTo.key)}><Icon name="right" size={14} /></button>
            )}
            {tracking ? (
              <button type="button" class="icon-btn stop sm" aria-label={t('Stop timer for {title}', { title: task.title })} title={t('Stop and save')} onClick={() => stopTimer()}><Icon name="stop" size={12} /></button>
            ) : (
              <button type="button" class="icon-btn play sm" aria-label={t('Start timer for {title}', { title: task.title })} title={t('Start a timer for this')} onClick={() => startTask(task)}><Icon name="play" size={12} /></button>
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

export function TaskList({ day, tasks, moveTo, readonly, flat, showDay, hideProject, empty }: {
  day: string | null;
  tasks: Task[];
  moveTo?: { key: string | null; label: string };
  readonly?: boolean;
  flat?: boolean;
  showDay?: boolean;
  hideProject?: boolean;
  empty?: ComponentChildren;
}) {
  const locked = !!readonly || !!flat;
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
      class={`task-list${from ? ' dragging' : ''}${reorder && !locked ? ' reordering' : ''}`}
      onDragOver={(e: DragEvent) => {
        if (locked || !dragged) return;
        e.preventDefault();
        setOver((cur) => (cur === null ? tasks.length : cur));
      }}
      onDragLeave={(e: DragEvent) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !(e.currentTarget as HTMLElement).contains(next)) setOver(null);
      }}
      onDrop={(e: DragEvent) => {
        if (locked || !dragged) return;
        e.preventDefault();
        const id = dragged;
        const at = over ?? tasks.length;
        dragged = null;
        reset();
        placeTask(id, day, at);
      }}
    >
      <ul class="tasks">
        {tasks.map((tsk, i) => (
          <TaskRow
            key={tsk.id} task={tsk} list={tasks} index={i} spent={spent.get(tsk.id) ?? 0} tracking={trackedId === tsk.id}
            moveTo={moveTo} readonly={readonly} flat={flat} showDay={showDay} hideProject={hideProject}
            dropMark={over === i ? 'before' : over === tasks.length && i === tasks.length - 1 ? 'after' : ''}
            onDragStart={() => setFrom(tsk.id)} onDragEnd={reset}
            onDragOver={(e: DragEvent) => {
              if (locked || !dragged) return;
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

export function QuickAdd({ day, placeholder, label, focusEvent, compact, projectId: inProject }: {
  /** The day this list is for. Text like "friday" in the line overrides it. */
  day: string | null;
  placeholder?: string;
  label: string;
  /** Listen for this window event and focus the field (the keyboard shortcut). */
  focusEvent?: boolean;
  compact?: boolean;
  /** Every task added here belongs to this project (unless the line says +other). */
  projectId?: string | null;
}) {
  const s = useData();
  const now = useNow(60_000);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const parsed = useMemo(() => parseTask(text, s.categories(), now, day, s.projects()), [text, day, s.getVersion(), Math.floor(now / MIN)]);
  // A task with the same name as an earlier one borrows its usual length and category, so a repeat costs one line.
  const hint = useMemo(
    () => (parsed.title ? taskHint(parsed.title, s.tasks(), spentByTask(s.entries(), now)) : null),
    [parsed.title, s.getVersion(), Math.floor(now / MIN)],
  );
  const estimate = parsed.estimate ?? hint?.estimate ?? null;
  const projectId = parsed.projectId ?? (parsed.newProject ? null : inProject ?? null);
  const project = s.project(projectId);
  // A category named in the line wins, then the project's own, then what earlier tasks of this name used.
  const categoryId = parsed.categoryId ?? project?.categoryId ?? hint?.categoryId ?? null;
  const cat = s.category(categoryId);

  useEffect(() => {
    if (!focusEvent) return;
    const on = () => input.current?.focus();
    window.addEventListener('tempo:focus-task', on);
    return () => window.removeEventListener('tempo:focus-task', on);
  }, [focusEvent]);

  const submit = () => {
    if (!parsed.title) return;
    const tsk = addTask({
      title: parsed.title, categoryId, tags: parsed.tags, day: parsed.day, estimate, at: parsed.at,
      priority: parsed.priority, repeat: parsed.repeat, projectId, newProject: parsed.newProject,
    });
    if (!tsk) return;
    setText('');
    if (parsed.day !== day) ui.toast(t('Added to {fmtPlanDay}', { fmtPlanDay: fmtPlanDay(parsed.day, Date.now()) }));
  };

  const chips: string[] = [];
  if (parsed.at) chips.push(fmtClock(parsed.at));
  if (estimate) chips.push(parsed.estimate ? fmtEstimate(estimate) : `${fmtEstimate(estimate)} (usual)`);
  if (parsed.priority) chips.push(PRIORITY_LABEL[parsed.priority]);
  if (project && !inProject) chips.push(`+${project.name}`);
  if (parsed.newProject) chips.push(t('New project “{name}”', { name: parsed.newProject }));
  if (cat) chips.push(cat.name);
  if (parsed.tags.length) chips.push(parsed.tags.map((tsk) => `#${tsk}`).join(' '));
  if (parsed.repeat) chips.push(REPEAT_LABEL[parsed.repeat].toLowerCase());

  return (
    <div class={`qa${compact ? ' compact' : ''}`}>
      <div class="qa-row">
        <Icon name="plus" size={16} />
        <input
          ref={input} class="qa-input" type="text" maxLength={200} autocomplete="off" aria-label={label} value={text}
          placeholder={placeholder ?? t('Add a task')} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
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
          <button type="button" class="btn sm primary" disabled={!parsed.title} onClick={submit}>{t('Add')} <kbd class="on-accent">↵</kbd></button>
        )}
      </div>
      {!text.trim() && focused && (
        <p class="qa-hint">{t('Try “call dentist tomorrow 30m !high #health”. Add a day, a length, !priority, #tag or @category.')}</p>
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
  const ids = late.map((tsk) => tsk.id);
  const names = late.slice(0, 2).map((tsk) => tsk.title);
  const more = late.length - names.length;
  return (
    <div class="banner rollover" role="group" aria-label={t('Unfinished tasks from earlier')}>
      <span>
        <Icon name="alert" size={16} />
        <span class="away-text">
          <strong>{tn(late.length, '{n} task left over from earlier', '{n} tasks left over from earlier')}</strong>
          <span class="ro-names">{names.join(', ')}{more > 0 ? t(' and {n} more', { n: more }) : ''}</span>
        </span>
      </span>
      <span class="away-actions">
        <button type="button" class="btn sm" onClick={() => carryOver(ids, todayKey(Date.now()))}>{t('Today')}</button>
        <button type="button" class="btn sm" onClick={() => carryOver(ids, tomorrowKey(Date.now()))}>{t('Tomorrow')}</button>
        <button type="button" class="btn sm ghost" onClick={() => carryOver(ids, null)}>{t('To inbox')}</button>
      </span>
    </div>
  );
}

/* ---------- what a running timer is for ---------- */

export function LinkedTask({ taskId, projectId }: { taskId: string | undefined; projectId?: string }) {
  const s = useData();
  const tsk = taskId ? s.snap.tasks?.[taskId] : undefined;
  const task = tsk && !tsk.deleted ? tsk : undefined;
  const project = s.project(projectId ?? task?.projectId);
  if (!task && !project) return null;
  return (
    <div class="linked-task">
      {task ? <Icon name="plan" size={14} /> : <Icon name="folder" size={14} />}
      <span class="lt-text">
        {task && <>{t('For')} <strong>{task.title}</strong></>}
        {task && project && ' · '}
        {project && <button type="button" class="link-btn proj-link" onClick={() => ui.openProject(project.id)}>{project.name}</button>}
      </span>
      {task && !task.done && <button type="button" class="link-btn" onClick={() => completeTask(task.id)}>{t('Mark done')}</button>}
      {task && <button type="button" class="link-btn" onClick={() => ui.openTask(task.id)}>{t('Open')}</button>}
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
const TIMES: [string, string][] = [[T('Morning'), '09:00'], [T('Midday'), '12:00'], [T('Afternoon'), '15:00'], [T('Evening'), '19:00']];

function TaskDialog({ target }: { target: { id: string; preset?: Partial<Task> } }) {
  const s = useData();
  const now = useNow(60_000);
  const close = () => ui.set({ taskEditor: null });
  const m = useModal(close);
  const existing = target.id === 'new' ? undefined : s.snap.tasks?.[target.id];
  const [tsk, setT] = useState<Task>(() => existing ?? { ...makeTask('task-' + newId(), { title: '' }, 0, Date.now()), ...target.preset });
  const [estText, setEstText] = useState(() => (tsk.estimate ? fmtEstimate(tsk.estimate) : ''));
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

  /** A start time belongs to a day, so choosing one puts an inbox task on today. */
  const setAt = (at: string | undefined) =>
    setT((x) => {
      const { at: _drop, ...rest } = x;
      void _drop;
      return at ? { ...rest, at, day: x.day ?? today } : rest;
    });

  const setEstimateText = (text: string) => {
    setEstText(text);
    patch({ estimate: parseMinutes(text) });
  };

  const addStep = () => {
    const text = stepText.trim().slice(0, 120);
    if (!text) return;
    patch({ subtasks: [...tsk.subtasks, { id: newId(), text, done: false }] });
    setStepText('');
  };

  const save = () => {
    if (!tsk.title.trim()) return setError(t('Give the task a name.'));
    if (estText.trim() && parseMinutes(estText) === null) return setError(t('Estimate looks like 45m or 1h 30m.'));
    const pending = stepText.trim() ? [...tsk.subtasks, { id: newId(), text: stepText.trim(), done: false }] : tsk.subtasks;
    const fields = tidyTaskFields(tsk.fields, store.category(tsk.categoryId));
    const { fields: _f, ...base } = tsk;
    void _f;
    saveTaskEdit({ ...base, ...(fields ? { fields } : {}), subtasks: pending });
    ui.toast(existing ? t('Task saved') : t('Added to {day}', { day: fmtPlanDay(tsk.day, Date.now()) }));
    close();
  };

  const remove = () => {
    if (!existing) return;
    close();
    deleteTask(existing.id);
  };

  const dayButtons: { key: string | null; label: string }[] = [
    { key: today, label: t('Today') },
    { key: tomorrow, label: t('Tomorrow') },
    { key: nextMonday, label: t('Next Monday') },
    { key: null, label: t('Inbox') },
  ];

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="task-dlg-title">
      <form class="dlg" noValidate onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}>
        <header class="dlg-head">
          <h2 id="task-dlg-title">{existing ? t('Edit task') : t('New task')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
        </header>

        <div class="field">
          <label for="task-title">{t('Task')}</label>
          <input id="task-title" class="ctl" type="text" maxLength={160} autocomplete="off" autoFocus value={tsk.title} placeholder={t('What needs doing?')} onInput={(e) => patch({ title: e.currentTarget.value })} />
        </div>

        <div class="field">
          <label id="task-day-l">{t('When')}</label>
          <div class="seg" role="group" aria-labelledby="task-day-l">
            {dayButtons.map((d) => (
              <button key={d.label} type="button" class={`seg-btn${tsk.day === d.key ? ' on' : ''}`} aria-pressed={tsk.day === d.key} onClick={() => patch({ day: d.key })}>{d.label}</button>
            ))}
            <input class="ctl date-ctl" type="date" aria-label={t('Pick a date')} value={tsk.day ?? ''} onInput={(e) => patch({ day: isDayKey(e.currentTarget.value) ? e.currentTarget.value : null })} />
          </div>
        </div>

        <div class="field">
          <label id="task-at-l">{t('Start time')} <span class="opt-note">{t('optional')}</span></label>
          <div class="seg" role="group" aria-labelledby="task-at-l">
            {TIMES.map(([label, hhmm]) => (
              <button key={hhmm} type="button" class={`seg-btn${tsk.at === hhmm ? ' on' : ''}`} aria-pressed={tsk.at === hhmm} onClick={() => setAt(tsk.at === hhmm ? undefined : hhmm)}>{t(label)} <span class="seg-sub">{fmtClock(hhmm)}</span></button>
            ))}
            <input class="ctl time-ctl" type="time" step={300} aria-label={t('Pick a start time')} value={tsk.at ?? ''} onInput={(e) => setAt(e.currentTarget.value || undefined)} />
          </div>
        </div>

        <div class="field">
          <label for="task-est">{t('How long')} <span class="opt-note">{t('optional')}</span></label>
          <div class="seg">
            {ESTIMATES.map((min) => (
              <button key={min} type="button" class={`seg-btn${tsk.estimate === min ? ' on' : ''}`} aria-pressed={tsk.estimate === min} onClick={() => setEstimateText(tsk.estimate === min ? '' : fmtEstimate(min))}>{fmtEstimate(min)}</button>
            ))}
            <input id="task-est" class="ctl est-ctl" type="text" inputMode="text" autocomplete="off" placeholder={t('Other, e.g. 1h 20m')} value={estText} onInput={(e) => setEstimateText(e.currentTarget.value)} />
          </div>
          {existing && spent >= MIN && <p class="hint">{tn(sessions, '{fmtDuration} tracked so far across {n} session.', '{fmtDuration} tracked so far across {n} sessions.', { fmtDuration: fmtDuration(spent) })}</p>}
        </div>

       <ProjectCombo
        id="task-project"
        value={tsk.projectId ?? null}
        onChange={(id) => setT((x) => {
          const { projectId: _drop, ...rest } = x;
          void _drop;

          // Joining a project also adopts its first area, unless the task already has one.
          const project = id ? store.project(id) : undefined;
          const cat = project?.categoryIds?.[0] ?? project?.categoryId ?? null;

          return id
            ? { ...rest, projectId: id, categoryId: x.categoryId ?? cat }
            : rest;
        })}
      />

        <div class="grid2">
          <div class="field">
            <label id="task-pri-l">{t('Priority')}</label>
            <div class="seg" role="group" aria-labelledby="task-pri-l">
              {([0, 1, 2] as TaskPriority[]).map((p) => (
                <button key={p} type="button" class={`seg-btn${tsk.priority === p ? ' on' : ''}`} aria-pressed={tsk.priority === p} onClick={() => patch({ priority: p })}>{p === 0 ? t('None') : PRIORITY_LABEL[p]}</button>
              ))}
            </div>
          </div>
          <div class="field">
            <label for="task-cat">{t('Category')}</label>
            <select id="task-cat" class="ctl select-ctl" value={tsk.categoryId ?? ''} onChange={(e) => patch({ categoryId: e.currentTarget.value || null })}>
              <option value="">{t('None')}</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>

        <TaskFieldsEditor category={store.category(tsk.categoryId) } value={tsk.fields} onChange={(fields) => patch({ fields })} />

        <div class="field">
          <label for="task-steps">{t('Steps')} <span class="opt-note">{t('optional')}</span></label>
          <ul class="ms-list">
            {tsk.subtasks.map((x) => (
              <li key={x.id}>
                <label class="check-inline">
                  <input type="checkbox" checked={x.done} onChange={() => patch({ subtasks: tsk.subtasks.map((y) => (y.id === x.id ? { ...y, done: !y.done } : y)) })} />
                  <span class={x.done ? 'done' : ''}>{x.text}</span>
                </label>
                <button type="button" class="mini" aria-label={t('Remove {text}', { text: x.text })} onClick={() => patch({ subtasks: tsk.subtasks.filter((y) => y.id !== x.id) })}><Icon name="x" size={14} /></button>
              </li>
            ))}
          </ul>
          <input id="task-steps" class="ctl" type="text" maxLength={120} autocomplete="off" value={stepText} placeholder={t('Add a step and press Enter')} onInput={(e) => setStepText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addStep(); } }} />
        </div>

        <div class="grid2">
          <div class="field">
            <label for="task-repeat">{t('Repeat')}</label>
            <select id="task-repeat" class="ctl select-ctl" value={tsk.repeat ?? ''} onChange={(e) => {
              const v = e.currentTarget.value as Repeat | '';
              setT((x) => {
                const { repeat: _drop, ...rest } = x;
                void _drop;
                return v ? { ...rest, repeat: v, day: x.day ?? today } : rest;
              });
            }}>
              <option value="">{t('Doesn’t repeat')}</option>
              {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
            </select>
          </div>
          <div class="field">
            <TagInput id="task-tags" tags={tsk.tags} onChange={(tags) => patch({ tags })} />
          </div>
        </div>

        <div class="field">
          <label for="task-notes">{t('Notes')} <span class="opt-note">{t('optional')}</span></label>
          <textarea id="task-notes" class="ctl" rows={3} maxLength={4000} value={tsk.notes} placeholder={t('Links, context, what “done” looks like')} onInput={(e) => patch({ notes: e.currentTarget.value })} />
        </div>

        {existing && (
          <label class="check-inline"><input type="checkbox" checked={tsk.done} onChange={(e) => patch({ done: e.currentTarget.checked, doneAt: e.currentTarget.checked ? Date.now() : undefined })} /> {t('Mark this task as done')}</label>
        )}

        {error && <p class="err" role="alert">{error}</p>}

        <footer class="dlg-foot">
          {existing && <button type="button" class="btn danger" onClick={remove}><Icon name="trash" size={15} /> {t('Delete')}</button>}
          <span class="spacer" />
          <button type="button" class="btn ghost" onClick={close}>{t('Cancel')}</button>
          <button type="submit" class="btn primary">{existing ? t('Save task') : t('Add task')} <kbd class="on-accent">{MOD} ↵</kbd></button>
        </footer>
      </form>
    </dialog>
  );
}
