import { useState } from 'preact/hooks';
import { store } from '../app';
import { hasScope, outcomeProgress, timeGoalProgress, weekId, type Pace } from '../core/insights';
import { newId } from '../core/state';
import { tagSuggestions } from '../core/suggest';
import { buildThreads } from '../core/threads';
import { fmtDuration } from '../core/time';
import type { Category, Goal } from '../core/types';
import { useModal } from './dialog';
import { catColor, plural } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

/* ---------- naming ---------- */

export function scopeText(g: Goal, cats: Category[], threadTitle?: string): string {
  const parts: string[] = [];
  const c = cats.find((x) => x.id === g.scope.categoryId);
  if (c) parts.push(c.name);
  if (threadTitle) parts.push(threadTitle);
  if (g.scope.tag) parts.push(`#${g.scope.tag}`);
  return parts.length ? parts.join(' · ') : 'Everything I track';
}

const metricWord = (g: Goal): string => (g.metric === 'hours' ? '' : g.metric === 'sessions' ? ' sessions' : ' days');

export function goalName(g: Goal, cats: Category[], threadTitle?: string): string {
  if (g.title.trim()) return g.title.trim();
  const amount = g.metric === 'hours' ? `${g.amount}h` : `${g.amount}${metricWord(g)}`;
  return `${scopeText(g, cats, threadTitle)}, ${amount} a ${g.period}`;
}

const PACE: Record<Pace, { text: string; cls: string }> = {
  done: { text: 'Reached', cls: 'good' },
  ahead: { text: 'Ahead', cls: 'good' },
  'on-track': { text: 'On track', cls: '' },
  behind: { text: 'Behind', cls: 'warn' },
  'not-started': { text: 'Not started', cls: 'muted' },
};

const threadTitleOf = (g: Goal): string | undefined => (g.scope.thread ? buildThreads(store.entries()).find((t) => t.key === g.scope.thread)?.title : undefined);

/* ---------- a goal, as it appears in Insights ---------- */

export function GoalRow({ goal, compact = false }: { goal: Goal; compact?: boolean }) {
  const s = useData();
  const now = useNow(60_000);
  const cats = s.categories();
  const title = goalName(goal, cats, threadTitleOf(goal));
  const color = catColor(s.category(goal.scope.categoryId ?? null));

  if (goal.kind === 'time') {
    const p = timeGoalProgress(goal, s.entries(), now);
    const pace = PACE[p.pace];
    return (
      <li class={`goal${compact ? ' compact' : ''}`}>
        <div class="goal-top">
          <span class="swatch" style={{ background: goal.scope.categoryId ? color : 'var(--accent)' }} />
          <span class="goal-title">{title}</span>
          <span class={`pace ${pace.cls}`}>{pace.text}</span>
          {!compact && <button type="button" class="mini" aria-label={`Edit goal ${title}`} onClick={() => ui.openGoal(goal.id)}><Icon name="edit" size={14} /></button>}
        </div>
        <div class="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)} aria-label={title}>
          <span style={{ width: `${Math.max(p.fraction > 0 ? 3 : 0, Math.round(p.fraction * 100))}%`, background: goal.scope.categoryId ? color : 'var(--accent)' }} />
        </div>
        <div class="goal-sub">
          <span>{p.label}</span>
          <span class="sep">·</span>
          <span>{p.remaining}</span>
          {!compact && goal.period === 'week' && (
            <span class="dots" title="The last four weeks" aria-label={`Last four weeks: ${p.history.map((h) => (h ? 'reached' : 'missed')).join(', ')}`}>
              {p.history.map((h, i) => <i key={i} class={h ? 'on' : ''} />)}
            </span>
          )}
        </div>
      </li>
    );
  }

  const o = outcomeProgress(goal, s.entries(), now);
  const due = o.daysLeft === null ? '' : o.daysLeft < 0 ? `${plural(-o.daysLeft, 'day')} overdue` : o.daysLeft === 0 ? 'Due today' : o.daysLeft === 1 ? 'Due tomorrow' : `${o.daysLeft} days left`;
  const toggle = (id: string) => store.saveGoal({ ...goal, milestones: goal.milestones.map((m) => (m.id === id ? { ...m, done: !m.done } : m)) }, Date.now());
  return (
    <li class={`goal outcome${compact ? ' compact' : ''}${goal.status === 'done' ? ' finished' : ''}`}>
      <div class="goal-top">
        <Icon name="flag" size={14} class="goal-flag" />
        <span class="goal-title">{title}</span>
        {goal.status === 'done' ? <span class="pace good">Done</span> : due && <span class={`pace ${o.daysLeft !== null && o.daysLeft < 0 ? 'warn' : 'muted'}`}>{due}</span>}
        {!compact && <button type="button" class="mini" aria-label={`Edit goal ${title}`} onClick={() => ui.openGoal(goal.id)}><Icon name="edit" size={14} /></button>}
      </div>
      {(o.total > 0 || goal.status === 'done') && (
        <div class="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(o.fraction * 100)} aria-label={`${title} milestones`}>
          <span style={{ width: `${Math.max(o.fraction > 0 ? 3 : 0, Math.round(o.fraction * 100))}%`, background: 'var(--accent)' }} />
        </div>
      )}
      <div class="goal-sub">
        {o.total > 0 && <span>{o.done} of {plural(o.total, 'milestone')}</span>}
        {o.total > 0 && hasScope(goal.scope) && <span class="sep">·</span>}
        {hasScope(goal.scope) && <span>{fmtDuration(o.spentMs)} spent{goal.budgetHours ? ` of about ${goal.budgetHours}h` : ''}</span>}
        {o.total === 0 && !hasScope(goal.scope) && <span>No milestones yet</span>}
      </div>
      {!compact && goal.milestones.length > 0 && goal.status !== 'done' && (
        <ul class="miles">
          {goal.milestones.map((m) => (
            <li key={m.id}>
              <label class="check-inline"><input type="checkbox" checked={m.done} onChange={() => toggle(m.id)} /> <span class={m.done ? 'done' : ''}>{m.text}</span></label>
            </li>
          ))}
        </ul>
      )}
      {compact && o.next && goal.status !== 'done' && <div class="goal-sub next">Next: {o.next}</div>}
    </li>
  );
}

/* ---------- the compact card on Today ---------- */

export function GoalsCard() {
  const s = useData();
  const now = useNow(60_000);
  const goals = s.goals().filter((g) => g.status === 'active');
  const time = goals.filter((g) => g.kind === 'time').sort((a, b) => timeGoalProgress(b, s.entries(), now).fraction - timeGoalProgress(a, s.entries(), now).fraction);
  const outcomes = goals.filter((g) => g.kind === 'outcome').sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const intention = s.reflection(weekIdBefore(now))?.change?.trim();
  const hasReal = s.entries().some((e) => e.source !== 'sample');

  if (!goals.length && !intention) {
    if (!hasReal) return null;
    return (
      <section class="card panel goals-empty" aria-label="Goals">
        <h3 class="eyebrow">Goals</h3>
        <p class="sub">Give your week a target and Tempo shows how you are doing, right here.</p>
        <button type="button" class="link-btn" onClick={() => ui.openGoal('new')}><Icon name="plus" size={13} /> Set a goal</button>
      </section>
    );
  }
  return (
    <section class="card panel" aria-label="Goals">
      <div class="card-head">
        <h3 class="eyebrow">This week</h3>
        <button type="button" class="link-btn" onClick={() => ui.set({ view: 'insights' })}>See all</button>
      </div>
      {intention && (
        <p class="intention"><Icon name="sparkle" size={13} /> <span><strong>Your aim this week:</strong> {intention}</span></p>
      )}
      <ul class="goals">
        {[...time.slice(0, 3), ...outcomes.slice(0, 2)].map((g) => <GoalRow key={g.id} goal={g} compact />)}
      </ul>
      {goals.length > 5 && <p class="sub small">{goals.length - 5} more in Insights</p>}
    </section>
  );
}

/** The week id of the week before the one containing `ts`: where last week's reflection is stored. */
function weekIdBefore(ts: number): string {
  return weekId(ts - 7 * 86_400_000);
}

/* ---------- the editor ---------- */

export function GoalEditor() {
  const { goalEditor } = useUi();
  if (!goalEditor) return null;
  return <GoalDialog key={goalEditor.id} target={goalEditor} />;
}

function blankGoal(kind: Goal['kind'], preset?: Partial<Goal>): Goal {
  return {
    id: 'goal-' + newId(), kind, title: '', scope: {}, metric: 'hours', amount: 5, period: 'week', milestones: [], status: 'active', createdAt: 0, updatedAt: 0, ...preset,
  };
}

function GoalDialog({ target }: { target: { id: string; preset?: Partial<Goal> } }) {
  const s = useData();
  const close = () => ui.set({ goalEditor: null });
  const m = useModal(close);
  const existing = target.id === 'new' ? undefined : s.snap.goals[target.id];
  const [g, setG] = useState<Goal>(() => existing ?? blankGoal(target.preset?.kind ?? 'time', target.preset));
  const [amountText, setAmountText] = useState(String(g.amount));
  const [msText, setMsText] = useState('');
  const [error, setError] = useState('');
  const cats = [...s.categories()].sort((a, b) => a.name.localeCompare(b.name));
  const tags = tagSuggestions(s.entries()).slice(0, 30);
  const threads = buildThreads(s.entries()).filter((t) => !g.scope.categoryId || t.categoryId === g.scope.categoryId).slice(0, 25);
  const patch = (p: Partial<Goal>) => setG((x) => ({ ...x, ...p }));
  const scope = (p: Partial<Goal['scope']>) => setG((x) => ({ ...x, scope: { ...x.scope, ...p } }));

  const addMilestone = () => {
    const t = msText.trim().slice(0, 100);
    if (!t) return;
    patch({ milestones: [...g.milestones, { id: newId(), text: t, done: false }] });
    setMsText('');
  };

  const save = () => {
    const amount = Number(amountText.replace(',', '.'));
    if (g.kind === 'time' && !(amount > 0)) return setError('Enter a target above zero.');
    if (g.kind === 'outcome' && !g.title.trim()) return setError('Name the outcome, for example “Ship the first version”.');
    const pending = msText.trim() ? [...g.milestones, { id: newId(), text: msText.trim().slice(0, 100), done: false }] : g.milestones;
    const clean: Goal = {
      ...g, title: g.title.trim().slice(0, 80), amount: g.kind === 'time' ? Math.round(amount * 100) / 100 : g.amount, milestones: pending,
      due: g.kind === 'outcome' && g.due ? g.due : undefined, budgetHours: g.kind === 'outcome' && g.budgetHours && g.budgetHours > 0 ? g.budgetHours : undefined,
      scope: { ...(g.scope.categoryId ? { categoryId: g.scope.categoryId } : {}), ...(g.scope.tag ? { tag: g.scope.tag } : {}), ...(g.scope.thread ? { thread: g.scope.thread } : {}) },
    };
    store.saveGoal(clean, Date.now());
    ui.toast(existing ? 'Goal saved' : 'Goal added');
    close();
  };

  const remove = () => {
    if (!existing) return;
    const prev = store.removeGoal(existing.id, Date.now());
    close();
    ui.toast('Goal removed', prev ? { label: 'Undo', run: () => store.saveGoal({ ...prev, deleted: false }, Date.now()) } : undefined);
  };

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="goal-title">
      <form class="dlg" noValidate onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}>
        <header class="dlg-head">
          <h2 id="goal-title">{existing ? 'Edit goal' : 'New goal'}</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button>
        </header>

        {!existing && (
          <div class="seg-wide" role="radiogroup" aria-label="Kind of goal">
            <button type="button" role="radio" aria-checked={g.kind === 'time'} class={g.kind === 'time' ? 'on' : ''} onClick={() => patch({ kind: 'time' })}>
              <strong>A target to keep up</strong><span>Hours or sessions, every week</span>
            </button>
            <button type="button" role="radio" aria-checked={g.kind === 'outcome'} class={g.kind === 'outcome' ? 'on' : ''} onClick={() => patch({ kind: 'outcome' })}>
              <strong>Something to finish</strong><span>An outcome with milestones and a date</span>
            </button>
          </div>
        )}

        <div class="field">
          <label for="goal-name">{g.kind === 'time' ? 'Name' : 'Outcome'} {g.kind === 'time' && <span class="opt-note">optional</span>}</label>
          <input id="goal-name" class="ctl" type="text" maxLength={80} autocomplete="off" autoFocus value={g.title} placeholder={g.kind === 'time' ? 'Named automatically if you leave it empty' : 'Ship the pdf reader v1'} onInput={(e) => patch({ title: e.currentTarget.value })} />
        </div>

        {g.kind === 'time' && (
          <div class="goal-amount">
            <div class="field">
              <label for="goal-amount">Target</label>
              <input id="goal-amount" class="ctl" type="text" inputMode="decimal" value={amountText} onInput={(e) => setAmountText(e.currentTarget.value)} />
            </div>
            <div class="field">
              <label for="goal-metric">Counted in</label>
              <select id="goal-metric" class="ctl select-ctl" value={g.metric} onChange={(e) => patch({ metric: e.currentTarget.value as Goal['metric'] })}>
                <option value="hours">Hours</option>
                <option value="sessions">Sessions</option>
                <option value="days">Days with any time</option>
              </select>
            </div>
            <div class="field">
              <label for="goal-period">Every</label>
              <select id="goal-period" class="ctl select-ctl" value={g.period} onChange={(e) => patch({ period: e.currentTarget.value as Goal['period'] })}>
                <option value="week">Week</option>
                <option value="day">Day</option>
              </select>
            </div>
          </div>
        )}

        <fieldset class="scope">
          <legend>What counts {g.kind === 'outcome' && <span class="opt-note">optional, to count time spent</span>}</legend>
          <div class="grid2">
            <div class="field">
              <label for="goal-cat">Category</label>
              <select id="goal-cat" class="ctl select-ctl" value={g.scope.categoryId ?? ''} onChange={(e) => scope({ categoryId: e.currentTarget.value || undefined, thread: undefined })}>
                <option value="">Any category</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div class="field">
              <label for="goal-tag">Tag</label>
              <select id="goal-tag" class="ctl select-ctl" value={g.scope.tag ?? ''} onChange={(e) => scope({ tag: e.currentTarget.value || undefined })}>
                <option value="">Any tag</option>
                {tags.map((t) => <option key={t.name} value={t.name}>#{t.name}</option>)}
              </select>
            </div>
          </div>
          {threads.length > 0 && (
            <div class="field">
              <label for="goal-thread">One piece of work</label>
              <select id="goal-thread" class="ctl select-ctl" value={g.scope.thread ?? ''} onChange={(e) => {
                const t = threads.find((x) => x.key === e.currentTarget.value);
                scope({ thread: e.currentTarget.value || undefined, categoryId: t?.categoryId ?? g.scope.categoryId });
              }}>
                <option value="">Any</option>
                {threads.map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}
              </select>
            </div>
          )}
          <p class="hint">{hasScope(g.scope) ? 'Only entries matching all of these count.' : 'Everything you track counts.'}</p>
        </fieldset>

        {g.kind === 'outcome' && (
          <>
            <div class="grid2">
              <div class="field">
                <label for="goal-due">Due <span class="opt-note">optional</span></label>
                <input id="goal-due" class="ctl" type="date" value={g.due ?? ''} onInput={(e) => patch({ due: e.currentTarget.value || undefined })} />
              </div>
              <div class="field">
                <label for="goal-budget">Estimate, hours <span class="opt-note">optional</span></label>
                <input id="goal-budget" class="ctl" type="text" inputMode="decimal" value={g.budgetHours ? String(g.budgetHours) : ''} placeholder="e.g. 20" onInput={(e) => patch({ budgetHours: Number(e.currentTarget.value.replace(',', '.')) || undefined })} />
              </div>
            </div>
            <div class="field">
              <label for="goal-ms">Milestones</label>
              <ul class="ms-list">
                {g.milestones.map((x) => (
                  <li key={x.id}>
                    <label class="check-inline"><input type="checkbox" checked={x.done} onChange={() => patch({ milestones: g.milestones.map((y) => (y.id === x.id ? { ...y, done: !y.done } : y)) })} /> <span class={x.done ? 'done' : ''}>{x.text}</span></label>
                    <button type="button" class="mini" aria-label={`Remove ${x.text}`} onClick={() => patch({ milestones: g.milestones.filter((y) => y.id !== x.id) })}><Icon name="x" size={14} /></button>
                  </li>
                ))}
              </ul>
              <div class="check-add">
                <input id="goal-ms" class="ctl" type="text" maxLength={100} value={msText} placeholder="Add a step and press Enter" autocomplete="off" onInput={(e) => setMsText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addMilestone(); } }} />
              </div>
            </div>
            {existing && (
              <label class="check-inline"><input type="checkbox" checked={g.status === 'done'} onChange={(e) => patch({ status: e.currentTarget.checked ? 'done' : 'active' })} /> Mark this outcome as done</label>
            )}
          </>
        )}

        {error && <p class="err" role="alert">{error}</p>}

        <footer class="dlg-foot">
          {existing && <button type="button" class="btn danger" onClick={remove}><Icon name="trash" size={15} /> Delete</button>}
          <span class="spacer" />
          <button type="button" class="btn ghost" onClick={close}>Cancel</button>
          <button type="submit" class="btn primary">{existing ? 'Save goal' : 'Add goal'} <kbd class="on-accent">{MOD} ↵</kbd></button>
        </footer>
      </form>
    </dialog>
  );
}

