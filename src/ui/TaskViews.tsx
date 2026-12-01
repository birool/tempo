
import { useState } from 'preact/hooks';
import { startTimer } from '../actions';
import { store } from '../app';
import { activeMs, fmtDuration } from '../core/time';
import type { Task } from '../core/types';
import { useData, useNow } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

type TaskView = 'inbox' | 'planner' | 'tasks';
type EditorValue = Task | 'new' | null;

function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDate(value: string, amount: number): string {
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + amount);
  return dateKey(date);
}

function dateLabel(value: string): string {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function TaskEditor({
  task,
  onClose,
}: {
  task: Task | null;
  onClose: () => void;
}) {
  const s = useData();
  const [title, setTitle] = useState(task?.title ?? '');
  const [note, setNote] = useState(task?.note ?? '');
  const [categoryId, setCategoryId] = useState(task?.categoryId ?? '');
  const [tags, setTags] = useState((task?.tags ?? []).join(', '));
  const [plannedDate, setPlannedDate] = useState(task?.plannedDate ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [priority, setPriority] = useState(String(task?.priority ?? 0));
  const [estimate, setEstimate] = useState(
    task?.estimateMinutes == null ? '' : String(task.estimateMinutes),
  );

  function save(event: Event) {
    event.preventDefault();

    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    const patch = {
      title: cleanTitle,
      note: note.trim(),
      categoryId: categoryId || null,
      tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      plannedDate: plannedDate || null,
      dueDate: dueDate || null,
      priority: Number(priority) as 0 | 1 | 2,
      estimateMinutes: estimate.trim() ? Math.max(1, Number(estimate)) : null,
      status: plannedDate ? 'planned' as const : 'inbox' as const,
    };

    if (task) {
      store.updateTask(task.id, patch, Date.now());
    } else {
      store.addTask(patch.title, Date.now(), patch);
    }

    onClose();
  }

  return (
    <form class="card task-editor" onSubmit={save}>
      <div class="task-editor-head">
        <h2>{task ? 'Edit task' : 'New task'}</h2>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close editor">
          <Icon name="x" />
        </button>
      </div>

      <label class="task-field">
        <span>Task name</span>
        <input
          class="ctl"
          value={title}
          onInput={(e) => setTitle(e.currentTarget.value)}
          placeholder="What needs to be done?"
          maxLength={180}
          required
          autoFocus
        />
      </label>

      <label class="task-field">
        <span>Notes</span>
        <textarea
          class="ctl"
          rows={2}
          value={note}
          onInput={(e) => setNote(e.currentTarget.value)}
          placeholder="Additional details (optional)"
        />
      </label>

      <div class="task-form-grid">
        <label class="task-field">
          <span>Planned day</span>
          <input
            class="ctl"
            type="date"
            value={plannedDate}
            onInput={(e) => setPlannedDate(e.currentTarget.value)}
          />
        </label>

        <label class="task-field">
          <span>Due date</span>
          <input
            class="ctl"
            type="date"
            value={dueDate}
            onInput={(e) => setDueDate(e.currentTarget.value)}
          />
        </label>

        <label class="task-field">
          <span>Priority</span>
          <select class="ctl" value={priority} onChange={(e) => setPriority(e.currentTarget.value)}>
            <option value="0">Normal</option>
            <option value="1">Important</option>
            <option value="2">Top priority</option>
          </select>
        </label>

        <label class="task-field">
          <span>Estimate (minutes)</span>
          <input
            class="ctl"
            type="number"
            min="1"
            max="100000"
            value={estimate}
            onInput={(e) => setEstimate(e.currentTarget.value)}
            placeholder="e.g. 45"
          />
        </label>
      </div>

      <label class="task-field">
        <span>Category</span>
        <select class="ctl" value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          <option value="">No category</option>
          {s.categories().map((category) => (
            <option value={category.id} key={category.id}>{category.name}</option>
          ))}
        </select>
      </label>

      <label class="task-field">
        <span>Tags <small>Separate with commas</small></span>
        <input
          class="ctl"
          value={tags}
          onInput={(e) => setTags(e.currentTarget.value)}
          placeholder="design, client, admin"
        />
      </label>

      <footer class="task-editor-foot">
        <button type="button" class="btn ghost" onClick={onClose}>Cancel</button>
        <button type="submit" class="btn primary" disabled={!title.trim()}>
          {task ? 'Save changes' : 'Add task'}
        </button>
      </footer>
    </form>
  );
}

function TaskRow({
  task,
  now,
  onEdit,
}: {
  task: Task;
  now: number;
  onEdit: (task: Task) => void;
}) {
    const s = useData();
    const entries = s.entries().filter((entry) => entry.taskId === task.id && !entry.deleted);
    const actual = entries.reduce((total, entry) => total + activeMs(entry, now), 0);
    const estimated = task.estimateMinutes == null ? null : task.estimateMinutes * 60_000;
    const difference = estimated == null ? null : actual - estimated;
    const isDone = task.status === 'done';
    const category = s.category(task.categoryId);

  function start() {
    startTimer({
      title: task.title,
      categoryId: task.categoryId,
      tags: task.tags,
      note: task.note,
      taskId: task.id,
    });
    ui.set({ view: 'today' });
  }

  return (
    <article class="task-row">
      <button
        type="button"
        class={`task-check${isDone ? ' done' : ''}`}
        aria-label={isDone ? 'Reopen task' : 'Complete task'}
        title={isDone ? 'Reopen task' : 'Complete task'}
        onClick={() =>
            isDone
            ? store.reopenTask(task.id, Date.now())
            : store.completeTask(task.id, Date.now())
        }
        >
        <Icon name="check" size={15} />
        </button>

      <button type="button" class="task-row-main" onClick={() => onEdit(task)}>
        <span class="task-row-title">{task.title}</span>
        <span class="task-row-meta">
          {category && <span>{category.name}</span>}
          {task.plannedDate && <span>Planned {task.plannedDate}</span>}
          {task.dueDate && <span>Due {task.dueDate}</span>}
          {estimated != null && (
            <span>Estimate: {fmtDuration(estimated)}</span>
            )}
            {actual > 0 && (
            <span>Actual: {fmtDuration(actual)}</span>
            )}
        </span>
        {task.note && <span class="task-row-note">{task.note}</span>}
        {difference != null && actual > 0 && (
  <span class={`task-time-difference ${difference > 0 ? 'over' : 'under'}`}>
    {difference > 0
      ? `${fmtDuration(difference)} over estimate`
      : difference < 0
        ? `${fmtDuration(-difference)} under estimate`
        : 'On estimate'}
  </span>
)}

      </button>

      <span class={`task-priority priority-${task.priority}`}>
        {task.priority === 2 ? 'Top' : task.priority === 1 ? 'Important' : ''}
      </span>

      {!isDone && (
  <button
    type="button"
    class="icon-btn task-start"
    onClick={start}
    title="Start timer for this task"
    aria-label="Start timer"
  >
    <Icon name="play" size={14} />
  </button>
)}
      <button type="button" class="icon-btn" onClick={() => onEdit(task)} title="Edit task" aria-label="Edit task">
        <Icon name="edit" size={14} />
      </button>
    </article>
  );
}

export function TaskViews({ view }: { view: TaskView }) {
  const s = useData();
  const now = useNow(30_000);
  const today = dateKey(new Date());
  const [selectedDate, setSelectedDate] = useState(today);
  const [editor, setEditor] = useState<EditorValue>(null);

  const all = s.tasks().filter((task) => !task.deleted);
  const open = all.filter((task) => task.status !== 'done' && task.status !== 'cancelled');
  const completed = all
  .filter((task) => task.status === 'done')
  .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));


  const inbox = open
    .filter((task) => task.status === 'inbox' || !task.plannedDate)
    .sort((a, b) => b.priority - a.priority || a.sortOrder - b.sortOrder);

  const planned = open
    .filter((task) => task.plannedDate === selectedDate)
    .sort((a, b) => b.priority - a.priority || a.sortOrder - b.sortOrder);

  const overdue = open
    .filter((task) => task.dueDate && task.dueDate < today)
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));

  const remaining = open
    .filter((task) => !overdue.includes(task))
    .sort((a, b) => {
      if (a.plannedDate !== b.plannedDate) {
        return (a.plannedDate ?? '9999').localeCompare(b.plannedDate ?? '9999');
      }
      return b.priority - a.priority || a.sortOrder - b.sortOrder;
    });

  const heading = view === 'inbox' ? 'Inbox' : view === 'planner' ? 'Planner' : 'Tasks';
  const description =
    view === 'inbox'
      ? 'A place for tasks that have not been scheduled yet.'
      : view === 'planner'
        ? 'Choose a day and decide what you want to work on.'
        : 'Everything that still needs your attention.';

  function editTask(task?: Task) {
    setEditor(task ?? 'new');
  }

  function renderRows(tasks: Task[]) {
    if (!tasks.length) {
      return <div class="task-empty">Nothing here right now.</div>;
    }

    return tasks.map((task) => (
      <TaskRow key={task.id} task={task} now={now} onEdit={editTask} />
    ));
  }

  return (
    <section class="task-page">
      <header class="task-page-head">
        <div>
          <p class="eyebrow">Your work</p>
          <h1>{heading}</h1>
          <p class="task-page-description">{description}</p>
        </div>
        <button type="button" class="btn primary" onClick={() => editTask()}>
          <Icon name="plus" size={15} /> New task
        </button>
      </header>

      {editor !== null && (
        <TaskEditor
          key={editor === 'new' ? 'new' : editor.id}
          task={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
        />
      )}

      {view === 'inbox' && (
        <section class="card task-section">
          <div class="task-section-head">
            <h2>Unscheduled</h2>
            <span>{inbox.length}</span>
          </div>
          {renderRows(inbox)}
        </section>
      )}

      {view === 'planner' && (
        <>
          <div class="card planner-date">
            <button type="button" class="icon-btn" onClick={() => setSelectedDate((d) => shiftDate(d, -1))} aria-label="Previous day">
              <Icon name="left" />
            </button>
            <div>
              <strong>{dateLabel(selectedDate)}</strong>
              <span>{selectedDate === today ? 'Today' : selectedDate < today ? 'Past day' : 'Upcoming day'}</span>
            </div>
            <button type="button" class="icon-btn" onClick={() => setSelectedDate((d) => shiftDate(d, 1))} aria-label="Next day">
              <Icon name="right" />
            </button>
            <button type="button" class="btn sm ghost" onClick={() => setSelectedDate(today)}>Today</button>
            <input
              class="ctl planner-date-input"
              type="date"
              value={selectedDate}
              onInput={(e) => setSelectedDate(e.currentTarget.value)}
              aria-label="Choose planning date"
            />
          </div>

          <section class="card task-section">
            <div class="task-section-head">
              <h2>Planned tasks</h2>
              <span>{planned.length}</span>
            </div>
            {renderRows(planned)}
            <button type="button" class="link-btn task-add-link" onClick={() => editTask()}>
              <Icon name="plus" size={14} /> Add to this day
            </button>
          </section>

          {planned.length > 0 && (
            <p class="task-planner-hint">
              Keep the plan realistic. You can move unfinished tasks to another day whenever you need.
            </p>
          )}
        </>
      )}

      {view === 'tasks' && (
        <>
          {overdue.length > 0 && (
            <section class="card task-section">
              <div class="task-section-head">
                <h2 class="task-overdue-heading">Overdue</h2>
                <span>{overdue.length}</span>
              </div>
              {renderRows(overdue)}
            </section>
          )}

          <section class="card task-section">
            <div class="task-section-head">
              <h2>Open tasks</h2>
              <span>{remaining.length}</span>
            </div>
            {renderRows(remaining)}
          </section>
          <section class="card task-section">
            <div class="task-section-head">
                <h2>Completed</h2>
                <span>{completed.length}</span>
            </div>
            {renderRows(completed)}
          </section>
        </>
      )}
    </section>
  );
}
