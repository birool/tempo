import { T, t } from '../i18n';
import { useState } from 'preact/hooks';
import { deleteTask, startTask } from '../actions';
import { store } from '../app';
import { newId } from '../core/state';
import { REPEAT_LABEL, addDaysKey, dayKey, fmtDayShort, isDayKey, nextOccurrence, spentMs } from '../core/tasks';
import { fmtDuration } from '../core/time';
import type { Repeat, Task } from '../core/types';
import { TagInput } from './ComboInput';
import { useModal } from './dialog';
import { useData, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

const ESTIMATES = [15, 30, 45, 60, 90, 120];
const PRIORITIES = [T('None'), T('Low'), T('Medium'), T('High')];

export function TaskSheet() {
  const { taskEditor } = useUi();
  if (!taskEditor) return null;
  return <TaskDialog key={taskEditor.id} target={taskEditor} />;
}

function blank(preset?: Partial<Task>): Task {
  return {
    id: newId(), title: '', notes: '', categoryId: null, tags: [], status: 'open', day: ui.state.view === 'plan' ? ui.state.planDay : dayKey(Date.now()),
    priority: 0, order: 0, subtasks: [], createdAt: 0, updatedAt: 0, ...preset,
  };
}

function TaskDialog({ target }: { target: { id: string; preset?: Partial<Task> } }) {
  const s = useData();
  const close = () => ui.set({ taskEditor: null });
  const m = useModal(close);
  const existing = target.id === 'new' ? undefined : s.snap.tasks[target.id];
  const [tsk, setT] = useState<Task>(() => existing ?? blank(target.preset));
  const [stepText, setStepText] = useState('');
  const [estText, setEstText] = useState(tsk.estimate ? String(tsk.estimate) : '');
  const [error, setError] = useState('');
  const now = Date.now();
  const todayK = dayKey(now);
  const patch = (p: Partial<Task>) => setT((x) => ({ ...x, ...p }));
  const cats = [...s.categories()].sort((a, b) => a.name.localeCompare(b.name));
  const spent = existing ? spentMs(s.entries(), existing.id, now) : 0;

  const addStep = () => {
    const text = stepText.trim().slice(0, 120);
    if (!text) return;
    patch({ subtasks: [...tsk.subtasks, { id: newId(), text, done: false }] });
    setStepText('');
  };

  const save = (then?: (saved: Task) => void) => {
    if (!tsk.title.trim()) return setError(t('Give the task a name.'));
    const est = Math.round(Number(estText.replace(',', '.')));
    const steps = stepText.trim() ? [...tsk.subtasks, { id: newId(), text: stepText.trim().slice(0, 120), done: false }] : tsk.subtasks;
    const next: Task = {
      ...tsk, title: tsk.title.trim().slice(0, 140), notes: tsk.notes.trim().slice(0, 2000), subtasks: steps,
      estimate: est > 0 && est <= 24 * 60 ? est : undefined, due: tsk.due && isDayKey(tsk.due) ? tsk.due : undefined, repeat: tsk.repeat,
    };
    // Moving to another list puts the task at the end of it.
    const moved = existing && existing.day !== next.day;
    const fresh: Partial<Task> & { title: string } = { ...next };
    delete fresh.order;
    const saved = existing ? store.saveTask(next, Date.now()) : store.addTask(fresh, Date.now());
    if (moved) store.moveTaskToDay(saved.id, next.day, Date.now());
    ui.toast(existing ? t('Task saved') : t('Task added'));
    close();
    then?.(store.task(saved.id) ?? saved);
  };

  const remove = () => {
    if (!existing) return;
    close();
    deleteTask(existing);
  };

  const dayButtons: { label: string; key: string | null }[] = [
    { label: t('Today'), key: todayK },
    { label: t('Tomorrow'), key: addDaysKey(todayK, 1) },
    { label: t('Next week'), key: addDaysKey(todayK, ((8 - new Date(now).getDay()) % 7) || 7) },
    { label: t('Inbox'), key: null },
  ];

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="task-title">
      <form class="dlg" noValidate onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); save(); } }}>
        <header class="dlg-head">
          <h2 id="task-title">{existing ? t('Task') : t('New task')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
        </header>

        <div class="field">
          <label for="task-name">{t('What needs doing')}</label>
          <input id="task-name" class="ctl" type="text" maxLength={140} autocomplete="off" autoFocus value={tsk.title} placeholder={t('Draft the project update')} onInput={(e) => patch({ title: e.currentTarget.value })} />
        </div>

        <div class="field">
          <span class="lbl">{t('When')}</span>
          <div class="seg" role="group" aria-label={t('When')}>
            {dayButtons.map((b) => (
              <button key={b.label} type="button" class="seg-btn" aria-pressed={tsk.day === b.key} data-on={tsk.day === b.key ? '1' : undefined} onClick={() => patch({ day: b.key })}>{b.label}</button>
            ))}
          </div>
          <input class="ctl" type="date" aria-label={t('Pick a date')} value={tsk.day ?? ''} onInput={(e) => patch({ day: e.currentTarget.value || null })} />
        </div>

        <div class="field">
          <span class="lbl">{t('Time needed')} <span class="opt-note">{t('optional')}</span></span>
          <div class="seg" role="group" aria-label={t('Estimate')}>
            {ESTIMATES.map((n) => (
              <button key={n} type="button" class="seg-btn" aria-pressed={Number(estText) === n} data-on={Number(estText) === n ? '1' : undefined} onClick={() => setEstText(Number(estText) === n ? '' : String(n))}>
                {n < 60 ? `${n}m` : `${n / 60}h`}
              </button>
            ))}
          </div>
          <input class="ctl" type="text" inputMode="numeric" aria-label={t('Estimate in minutes')} placeholder={t('or minutes, e.g. 25')} value={estText} onInput={(e) => setEstText(e.currentTarget.value.replace(/[^\d]/g, ''))} />
        </div>

        <div class="field">
          <span class="lbl">{t('Priority')}</span>
          <div class="seg" role="group" aria-label={t('Priority')}>
            {PRIORITIES.map((p, i) => (
              <button key={p} type="button" class="seg-btn" aria-pressed={tsk.priority === i} data-on={tsk.priority === i ? '1' : undefined} onClick={() => patch({ priority: i as Task['priority'] })}>{t(p)}</button>
            ))}
          </div>
        </div>

        <div class="grid2">
          <div class="field">
            <label for="task-cat">{t('Category')}</label>
            <select id="task-cat" class="ctl select-ctl" value={tsk.categoryId ?? ''} onChange={(e) => patch({ categoryId: e.currentTarget.value || null })}>
              <option value="">{t('None')}</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div class="field">
            <label for="task-due">{t('Deadline')} <span class="opt-note">{t('optional')}</span></label>
            <input id="task-due" class="ctl" type="date" value={tsk.due ?? ''} onInput={(e) => patch({ due: e.currentTarget.value || undefined })} />
          </div>
        </div>

        <div class="field">
          <label for="task-repeat">{t('Repeat')}</label>
          <select id="task-repeat" class="ctl select-ctl" value={tsk.repeat ?? ''} onChange={(e) => patch({ repeat: (e.currentTarget.value || undefined) as Repeat | undefined })}>
            <option value="">{t('Does not repeat')}</option>
            {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
          </select>
          {tsk.repeat && <p class="hint">{t('After you finish it, the next one is planned for {toLowerCase}.', { toLowerCase: fmtDayShort(nextOccurrence(tsk.day && tsk.day > todayK ? tsk.day : todayK, tsk.repeat), todayK).toLowerCase() })}</p>}
        </div>

        <div class="field">
          <label for="task-step">{t('Steps')} <span class="opt-note">{t('optional')}</span></label>
          <ul class="ms-list">
            {tsk.subtasks.map((x) => (
              <li key={x.id}>
                <label class="check-inline"><input type="checkbox" checked={x.done} onChange={() => patch({ subtasks: tsk.subtasks.map((y) => (y.id === x.id ? { ...y, done: !y.done } : y)) })} /> <span class={x.done ? 'done' : ''}>{x.text}</span></label>
                <button type="button" class="mini" aria-label={t('Remove {text}', { text: x.text })} onClick={() => patch({ subtasks: tsk.subtasks.filter((y) => y.id !== x.id) })}><Icon name="x" size={14} /></button>
              </li>
            ))}
          </ul>
          <input id="task-step" class="ctl" type="text" maxLength={120} autocomplete="off" value={stepText} placeholder={t('Add a step and press Enter')} onInput={(e) => setStepText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addStep(); } }} />
        </div>

        <div class="field">
          <label for="task-notes">{t('Notes')} <span class="opt-note">{t('optional')}</span></label>
          <textarea id="task-notes" class="ctl area" rows={3} maxLength={2000} value={tsk.notes} placeholder={t('Links, details, what done looks like')} onInput={(e) => patch({ notes: e.currentTarget.value })} />
        </div>

        <TagInput id="task-tags" tags={tsk.tags} onChange={(tags) => patch({ tags })} />

        {existing && spent > 0 && <p class="hint">{t('{fmtDuration} tracked on this task so far.', { fmtDuration: fmtDuration(spent) })}</p>}
        {error && <p class="err" role="alert">{error}</p>}

        <footer class="dlg-foot">
          {existing && <button type="button" class="btn danger" onClick={remove}><Icon name="trash" size={15} /> {t('Delete')}</button>}
          <span class="spacer" />
          {existing && existing.status === 'open' && (
            <button type="button" class="btn" onClick={() => save((saved) => startTask(saved))}><Icon name="play" size={13} /> {t('Start')}</button>
          )}
          <button type="submit" class="btn primary">{existing ? t('Save') : t('Add task')} <kbd class="on-accent">{MOD} ↵</kbd></button>
        </footer>
      </form>
    </dialog>
  );
}
