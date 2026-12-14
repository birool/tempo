import { locale, T, t, tn } from '../i18n';
import { useMemo, useState } from 'preact/hooks';
import { deleteProject, saveProjectEdit, setProjectStatus } from '../actions';
import { store } from '../app';
import { newId } from '../core/state';
import { HEALTH_LABEL, makeProject, projectOfEntry, projectStats, sortProjects, type ProjectStats } from '../core/projects';
import { fmtEstimate, fmtPlanDay, todayKey } from '../core/tasks';
import { MIN, fmtDuration } from '../core/time';
import type { Project, Task } from '../core/types';
import { catColor } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { QuickAdd, TaskList } from './Tasks';
import { useModal } from './dialog';
import { ui } from './ui-state';
import { ProjectCreateCard } from './ProjectCreateCard';
import { ProjectForm, type ProjectDraft } from './ProjectForm';

/* ---------- small pieces ---------- */

const fmtDate = (key: string): string => new Date(key + 'T00:00:00').toLocaleDateString(locale(), { month: 'short', day: 'numeric' });

/** "Due in 5 days", "2 days overdue", "Due Jan 15". */
function dueText(p: Project, st: ProjectStats): string {
  if (!p.due || st.daysLeft === null) return '';
  const d = st.daysLeft;
  if (d < 0) return tn(-d, '{n} day overdue', '{n} days overdue');
  if (d === 0) return t('Due today');
  if (d === 1) return t('Due tomorrow');
  return d <= 21 ? t('Due in {d} days', { d }) : t('Due {date}', { date: fmtDate(p.due) });
}

function Health({ st }: { st: ProjectStats }) {
  return <span class={`health ${st.health}`}>{HEALTH_LABEL[st.health]}</span>;
}

function Bar({ value, over }: { value: number; over?: boolean }) {
  return (
    <div class={`pbar${over ? ' over' : ''}`} role="img" aria-label={t('{round}%', { round: Math.round(value * 100) })}>
      <span style={{ width: `${Math.min(100, Math.round(value * 100))}%` }} />
    </div>
  );
}

/** One line that says what a project needs, in the words a person would use. */
function nudge(p: Project, st: ProjectStats): string {
  if (p.status === 'done') return t('Finished. Nicely done.');
  if (p.status === 'paused') return t('Paused. Nothing is expected of it until you resume.');
  if (!st.total) return t('Add the first task to get it moving. A single next step is enough.');
  if (!st.open) return t('Every task is done. Mark the project done, or add what comes next.');
  if (st.overdue) return tn(st.overdue, '{n} task slipped past its day. Move it to a day that works.', '{n} tasks slipped past their day. Move them to a day that works.');
  if (st.health === 'overdue') return t('The due day has passed. Move the date, or finish what is left.');
  if (st.health === 'at-risk') return st.unplanned ? tn(st.unplanned, '{n} task with no day yet and the due day is close. Plan them now.', '{n} tasks with no day yet and the due day is close. Plan them now.') : t('The due day is close and a lot is left. Focus on what matters most.');
  if (st.health === 'idle') return t('Nothing has happened here for two weeks. Do one small thing, or pause it.');
  if (st.unplanned === st.open) return t('None of the open tasks are planned for a day yet.');
  return st.next ? t('Next: {title}', { title: st.next.title }) : '';
}

/* ---------- the list ---------- */

function ProjectCard({ p, st }: { p: Project; st: ProjectStats }) {
  const areas = store.areasOf(p);
  const cat = areas[0];
  const due = dueText(p, st);
  return (
    <button type="button" class={`pcard ${p.status}`} style={{ '--c': catColor(cat) }} onClick={() => ui.openProject(p.id)}>
      <span class="pc-top">
        <span class="pc-name">{p.name}</span>
        <Health st={st} />
      </span>
      {st.total > 0 && <Bar value={st.progress} />}
      <span class="pc-meta">
        {st.total > 0 ? <span>{tn(st.total, '{done} of {n} task', '{done} of {n} tasks', { done: st.done })}</span> : <span>{t('No tasks yet')}</span>}
        {due && <span class={st.daysLeft !== null && st.daysLeft < 0 ? 'bad' : ''}>{due}</span>}
        {st.spent >= MIN && <span>{fmtDuration(st.spent)}</span>}
        {areas.map((area) => (
          <span key={area.id} class="pc-cat">
            <i style={{ background: catColor(area) }} />
            {area.name}
          </span>
        ))}
      </span>
      {p.status === 'active' && st.next && <span class="pc-next"><Icon name="right" size={12} />{st.next.title}</span>}
    </button>
  );
}

const IDEAS = [T('Website relaunch'), T('Trip planning'), T('Learn something new'), T('Home projects')];

function ProjectList() {
  const s = useData();
  const now = useNow(60_000);
  const [preset, setPreset] = useState<{ name: string; n: number } | null>(null);
  const today = todayKey(now);
  const tasks = Object.values(s.snap.tasks ?? {});
  const entries = s.entries();
  const all = sortProjects(s.projects());
  const stats = useMemo(
    () => new Map(all.map((p) => [p.id, projectStats(p, tasks, entries, today, now)])),
    [s.getVersion(), today, Math.floor(now / MIN)], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const live = all.filter((p) => p.status !== 'done');
  const done = all.filter((p) => p.status === 'done');

  const create = (d: ProjectDraft) => {
    const order = all.reduce((n, x) => Math.max(n, x.order), 0) + 1;
    const saved = saveProjectEdit(makeProject('proj-' + newId(), d.name, order, Date.now(), d));
    ui.toast(t('Created {name}', { name: saved.name }), { label: t('Open'), run: () => ui.openProject(saved.id) });
  };

  return (
    <div class="projects">
      <ProjectCreateCard
        categories={s.categories()} todayKey={today} preset={preset}
        onCreateArea={(n) => store.ensureCategory(n, Date.now()).id} onCreate={create}
      />

      {!all.length && (
        <section class="card panel proj-empty">
          <strong>{t('Group work toward an outcome')}</strong>
          <p class="sub">{t('A project collects the tasks and time that belong together, then shows how far along it is. Start with one, or tap an idea.')}</p>
          <div class="pills">{IDEAS.map((i) => <button type="button" class="pill" key={i} onClick={() => setPreset({ name: t(i), n: Date.now() })}><span class="pill-main">{t(i)}</span></button>)}</div>
        </section>
      )}

      {live.length > 0 && (
        <div class="pgrid">{live.map((p) => <ProjectCard key={p.id} p={p} st={stats.get(p.id) as ProjectStats} />)}</div>
      )}

      {done.length > 0 && (
        <details class="done-sect">
          <summary>{t('Finished')} <span class="badge muted">{done.length}</span></summary>
          <div class="pgrid">{done.map((p) => <ProjectCard key={p.id} p={p} st={stats.get(p.id) as ProjectStats} />)}</div>
        </details>
      )}
    </div>
  );
}

/* ---------- one project ---------- */

function openSorted(tasks: Task[]): Task[] {
  return tasks.filter((tsk) => !tsk.done).sort((a, b) => (a.day === null ? 1 : 0) - (b.day === null ? 1 : 0) || (a.day ?? '').localeCompare(b.day ?? '') || (a.at ?? '99').localeCompare(b.at ?? '99') || a.order - b.order);
}

function ProjectDetail({ project: p }: { project: Project }) {
  const s = useData();
  const now = useNow(30_000);
  const today = todayKey(now);
  const tasks = Object.values(s.snap.tasks ?? {});
  const entries = s.entries();
  const st = projectStats(p, tasks, entries, today, now);
  const mine = tasks.filter((tsk) => !tsk.deleted && tsk.projectId === p.id);
  const open = openSorted(mine);
  const done = mine.filter((tsk) => tsk.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const areas = s.areasOf(p);
  const cat = areas[0];
  const tp = new Map(tasks.map((tsk) => [tsk.id, tsk.projectId]));
  const recent = entries.filter((e) => projectOfEntry(e, tp) === p.id).sort((a, b) => b.start - a.start).slice(0, 5);
  const due = dueText(p, st);
  const message = nudge(p, st);
  const [editing, setEditing] = useState(false);

  return (
    <div class="pdetail" style={{ '--c': catColor(cat) }}>
      <button type="button" class="back" onClick={() => ui.openProject(null)}><Icon name="left" size={16} /> {t('Projects')}</button>

      {editing ? (
        <section class="card panel" aria-label={t('Edit project')}>
          <h3 class="eyebrow">{t('Edit project')}</h3>
          <ProjectForm
            key={p.id} mode="edit" initial={p} categories={s.categories()} todayKey={today}
            onCreateArea={(n) => store.ensureCategory(n, Date.now()).id}
            onSubmit={(d) => { saveProjectEdit({ ...p, ...d, order: p.order }); ui.toast(t('Project saved')); setEditing(false); }}
            onCancel={() => setEditing(false)} onDelete={() => deleteProject(p.id)}
          />
        </section>
      ) : (
      <section class="card panel">
        <header class="pd-head">
          <div class="pd-title">
            <h2>{p.name}</h2>
            <span class="pd-sub">
              <Health st={st} />
              {areas.map((area) => (
                <span key={area.id} class="pc-cat">
                  <i style={{ background: catColor(area) }} />
                  {area.name}
                </span>
              ))}
              {due && <span class={st.daysLeft !== null && st.daysLeft < 0 ? 'bad' : ''}>{due}</span>}
            </span>
          </div>
          <div class="pd-actions">
            <button type="button" class="btn sm" onClick={() => setEditing(true)}><Icon name="edit" size={14} /> {t('Edit')}</button>
          </div>
        </header>

        <dl class="pr-stats pd-stats">
          <div>
            <dt>{t('Progress')}</dt>
            <dd>{st.done}<span> {t('of {total}', { total: st.total })}</span></dd>
            <Bar value={st.progress} />
          </div>
          <div>
            <dt>{t('Time')}</dt>
            <dd>{st.spent >= MIN ? fmtDuration(st.spent) : t('0m')}{p.budget ? <span> {t('of {fmtEstimate}', { fmtEstimate: fmtEstimate(p.budget) })}</span> : null}</dd>
            {st.budgetUsed !== null ? <Bar value={st.budgetUsed} over={st.budgetUsed > 1} /> : <span class="sub small">{st.spent >= MIN ? tn(recent.length, '{n} session recently', '{n} sessions recently') : t('Nothing tracked yet')}</span>}
          </div>
          <div>
            <dt>{t('Open')}</dt>
            <dd>{st.open}</dd>
            <span class="sub small">{st.overdue ? t('{n} behind', { n: st.overdue }) : st.unplanned ? t('{n} with no day', { n: st.unplanned }) : t('all planned')}</span>
          </div>
        </dl>

        {message && <p class={`pd-nudge ${st.health}`}>{message}</p>}
        {p.notes && <p class="pd-notes">{p.notes}</p>}
                {p.outcome && (
          <div class="pd-extra">
            <h3 class="eyebrow">{t('Desired outcome')}</h3>
            <p>{p.outcome}</p>
          </div>
        )}

        {p.startDate && (
          <p class="sub small">{t('Started: {fmtDate}', { fmtDate: fmtDate(p.startDate) })}</p>
        )}

        {p.priority !== undefined && p.priority > 0 && (
          <p class="sub small">
            {t('Priority: {v}', { v: [t('None'), t('Low'), t('Medium'), t('High')][p.priority] })}
          </p>
        )}

        {p.tags?.length ? (
          <div class="chips">
            {p.tags.map(tag => <span class="badge muted" key={tag}>{tag}</span>)}
          </div>
        ) : null}

        {p.milestones?.length ? (
          <div class="pd-extra">
            <h3 class="eyebrow">{t('Milestones')}</h3>
            <ul class="recent">
              {p.milestones.map(item => (
                <li key={item.id}>
                  <span>{item.done ? '✓' : '○'} {item.text}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {p.links?.some(link => link.url) && (
          <div class="pd-extra">
            <h3 class="eyebrow">{t('Project links')}</h3>
            <ul class="recent">
              {p.links.filter(link => link.url).map(link => (
                <li key={link.id}>
                  <a href={link.url} target="_blank" rel="noopener noreferrer">
                    {link.label || link.url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        
      </section>
      )}

      <section class="card panel">
        <div class="card-head">
          <h3 class="eyebrow">{t('Tasks')}</h3>
          {open.length > 0 && <span class="sub small">{t('soonest first')}</span>}
        </div>
        <QuickAdd day={null} projectId={p.id} label={t('Add a task to {name}', { name: p.name })} placeholder={t('Add a task to {name}', { name: p.name })} compact />
        <TaskList
          day={null} tasks={open} flat showDay hideProject moveTo={{ key: today, label: 'today' }}
          empty={!mine.length ? <p class="sub small tt-empty">{t('No tasks yet. Type one above. Add a day like “friday” or “tomorrow 3pm” to plan it as you go.')}</p> : undefined}
        />
        {done.length > 0 && (
          <details class="done-sect">
            <summary>{t('Done')} <span class="badge muted">{done.length}</span></summary>
            <TaskList day={null} tasks={done} readonly hideProject />
          </details>
        )}
      </section>

      {recent.length > 0 && (
        <section class="card panel">
          <h3 class="eyebrow">{t('Recent work')}</h3>
          <ul class="recent">
            {recent.map((e) => (
              <li key={e.id}>
                <span class="r-title">{e.title || store.category(e.categoryId)?.name || t('Untitled')}</span>
                <span class="r-meta">{fmtPlanDay(todayKey(e.start), now)} · {fmtDuration(((e.end ?? now) - e.start))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.status !== 'done' ? (
        <button type="button" class="btn finish" onClick={() => setProjectStatus(p.id, 'done')}><Icon name="check" size={15} /> {t('Mark project done')}</button>
      ) : (
        <button type="button" class="btn" onClick={() => setProjectStatus(p.id, 'active')}>{t('Reopen project')}</button>
      )}
    </div>
  );
}

export function Projects() {
  const { projectOpen } = useUi();
  const s = useData();
  const p = s.project(projectOpen);
  return p ? <ProjectDetail project={p} /> : <ProjectList />;
}

/* ---------- the editor ---------- */

export function ProjectEditor() {
  const { projectEditor } = useUi();
  if (!projectEditor) return null;
  return <ProjectDialog key={projectEditor.id} target={projectEditor} />;
}

function ProjectDialog({ target }: { target: { id: string; preset?: Partial<Project> } }) {
  const s = useData();
  const now = useNow(60_000);
  const close = () => ui.set({ projectEditor: null });
  const m = useModal(close);
  const existing = target.id === 'new' ? undefined : s.project(target.id);
  const initial: ProjectDraft = existing ?? { name: '', status: 'active', categoryId: null, notes: '', ...target.preset };

  const save = (d: ProjectDraft) => {
    const order = existing ? existing.order : s.projects().reduce((n, x) => Math.max(n, x.order), 0) + 1;
    const saved = saveProjectEdit(existing ? { ...existing, ...d, order } : makeProject('proj-' + newId(), d.name, order, Date.now(), d));
    ui.toast(existing ? t('Project saved') : t('Created {name}', { name: saved.name }));
    close();
    if (!existing) ui.openProject(saved.id);
  };

  return (
    <dialog class="sheet" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="proj-dlg-title">
      <div class="dlg">
        <header class="dlg-head">
          <h2 id="proj-dlg-title">{existing ? t('Edit project') : t('New project')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
        </header>
        <ProjectForm
          narrow mode={existing ? 'edit' : 'new'} initial={initial} categories={s.categories()} todayKey={todayKey(now)}
          onCreateArea={(n) => store.ensureCategory(n, Date.now()).id}
          onSubmit={save} onCancel={close} onDelete={existing ? () => { close(); deleteProject(existing.id); } : undefined}
        />
      </div>
    </dialog>
  );
}
