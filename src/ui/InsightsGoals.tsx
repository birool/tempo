import { T, t, tn } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { store } from '../app';
import { planFindings, planStats } from '../core/planstats';
import { fmtEstimate } from '../core/tasks';
import { timeByProject } from '../core/projects';
import { DAY, MIN, addDays, fmtDuration } from '../core/time';
import { weekId } from '../core/insights';
import { GoalRow } from './Goals';
import { catColor } from './helpers';
import { useData } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

/** Where the time went by project, with the share of all tracked time that belonged to a project at all. */
export function ProjectTime({ from, to, now }: { from: number; to: number; now: number }) {
  const s = useData();
  const rows = useMemo(() => {
    const byId = timeByProject(s.entries(), Object.values(s.snap.tasks ?? {}), from, to, now);
    return [...byId.entries()]
      .map(([id, ms]) => ({ project: s.project(id), ms }))
      .filter((r) => r.project && r.ms >= MIN)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 6);
  }, [s.getVersion(), from, to, Math.floor(now / MIN)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;
  const top = rows[0].ms;
  return (
    <section class="card panel" aria-label={t('Time by project')}>
      <h3 class="eyebrow">{t('By project')}</h3>
      <ul class="proj-bars">
        {rows.map(({ project, ms }) => {
          const p = project as NonNullable<typeof project>;
          return (
            <li key={p.id}>
              <button type="button" class="link-row" onClick={() => ui.openProject(p.id)}>
                <span class="lr-name"><i class="swatch" style={{ background: catColor(s.category(p.categoryId)) }} />{p.name}</span>
                <span class="mono">{fmtDuration(ms)}</span>
              </button>
              <div class="pbar"><span style={{ width: `${Math.round((ms / top) * 100)}%` }} /></div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How the plan went: what got done, how realistic the estimates were, and how much of the time was spent on chosen work. */
export function PlanReview({ from, to, week, isCurrent, now }: { from: number; to: number; week: boolean; isCurrent: boolean; now: number }) {
  const s = useData();
  const version = s.getVersion();
  const data = useMemo(() => {
    const tasks = Object.values(s.snap.tasks ?? {});
    const entries = s.entries();
    const cur = planStats(tasks, entries, from, to, now);
    // A week in progress is compared with the same stretch of the week before, like the rest of Insights.
    const span = week && isCurrent ? Math.min(now, to) - from : to - from;
    const prevFrom = addDays(from, week ? -7 : -1);
    const prev = planStats(tasks, entries, prevFrom, week ? prevFrom + span : from, now);
    return { cur, prev };
  }, [version, from, to, Math.floor(now / MIN)]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cur, prev } = data;

  if (!cur.planned) {
    return (
      <section class="card panel" aria-label={t('Plan versus reality')}>
        <h3 class="eyebrow">{t('Plan vs. reality')}</h3>
        <p class="sub">{t('Plan a day ahead and this fills in: what you finished, how long things really took against your estimates, and how much of your time went to the work you chose.')}</p>
        <button type="button" class="btn sm" onClick={() => ui.set({ view: 'plan' })}><Icon name="plan" size={14} /> {t('Plan a day')}</button>
      </section>
    );
  }

  const finds = planFindings(cur, prev, week ? t('the week before') : t('the day before'), fmtEstimate);
  const acc = cur.accuracy;
  const accText = acc === null ? '–' : acc > 1.1 ? `+${Math.round((acc - 1) * 100)}%` : acc < 0.9 ? `−${Math.round((1 - acc) * 100)}%` : t('On target');
  const accSub = acc === null ? t('Needs a few tracked tasks') : acc > 1.1 ? t('took longer than planned') : acc < 0.9 ? t('took less than planned') : t('estimates match reality');
  const share = cur.tracked >= 30 * MIN ? Math.round((cur.onPlan / cur.tracked) * 100) : null;

  return (
    <section class="card panel" aria-label={t('Plan versus reality')}>
      <h3 class="eyebrow">{t('Plan vs. reality')}</h3>
      <dl class="pr-stats">
        <div><dt>{t('Finished')}</dt><dd>{cur.done}<span> {t('of {planned}', { planned: cur.planned })}</span></dd><dd class="sub small">{cur.rate !== null ? t('{pct}% of the plan', { pct: Math.round(cur.rate * 100) }) : ''}</dd></div>
        <div><dt>{t('Estimates')}</dt><dd class={acc !== null && acc > 1.1 ? 'warn' : ''}>{accText}</dd><dd class="sub small">{accSub}</dd></div>
        <div><dt>{t('On plan')}</dt><dd>{share === null ? '–' : `${share}%`}</dd><dd class="sub small">{share === null ? t('of tracked time') : t('of tracked time was planned')}</dd></div>
      </dl>
      {finds.length > 0 && (
        <ul class="finds">
          {finds.map((f) => <li key={f.id} class={f.tone}><i aria-hidden="true" /><span>{f.text}</span></li>)}
        </ul>
      )}
    </section>
  );
}

/* ---------- goals ---------- */

export function GoalsSection() {
  const s = useData();
  const active = s.goals().filter((g) => g.status === 'active');
  const done = s.goals().filter((g) => g.status === 'done');
  const time = active.filter((g) => g.kind === 'time');
  const outcomes = active.filter((g) => g.kind === 'outcome').sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  return (
    <section class="card panel goals-sec" aria-label={t('Goals')}>
      <div class="card-head">
        <h3 class="eyebrow">{t('Goals')}</h3>
        <button type="button" class="btn sm" onClick={() => ui.openGoal('new')}><Icon name="plus" size={14} /> {t('Add goal')}</button>
      </div>
      {!active.length && !done.length ? (
        <div class="goal-start">
          <p class="sub">{t('Goals turn your tracked time into something you can aim at. Two kinds, both simple.')}</p>
          <div class="starters">
            <button type="button" class="starter" onClick={() => ui.openGoal('new', { kind: 'time', metric: 'hours', amount: 5, period: 'week' })}>
              <Icon name="target" size={18} />
              <strong>{t('Keep up a target')}</strong>
              <span>{t('For example 5 hours of Learning every week.')}</span>
            </button>
            <button type="button" class="starter" onClick={() => ui.openGoal('new', { kind: 'outcome' })}>
              <Icon name="flag" size={18} />
              <strong>{t('Finish something')}</strong>
              <span>{t('An outcome with a few milestones and a date.')}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {time.length > 0 && <ul class="goals">{time.map((g) => <GoalRow key={g.id} goal={g} />)}</ul>}
          {outcomes.length > 0 && (
            <>
              {time.length > 0 && <h4 class="sub-h">{t('Outcomes')}</h4>}
              <ul class="goals">{outcomes.map((g) => <GoalRow key={g.id} goal={g} />)}</ul>
            </>
          )}
          {done.length > 0 && (
            <details class="done-goals">
              <summary>{tn(done.length, '{n} finished goal', '{n} finished goals')}</summary>
              <ul class="goals">{done.map((g) => <GoalRow key={g.id} goal={g} />)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/* ---------- the weekly look back ---------- */

const MOODS = [T('Rough'), T('So-so'), T('Okay'), T('Good'), T('Great')];

export function ReflectionCard({ week }: { week: string }) {
  const s = useData();
  const saved = s.reflection(week);
  const prevWeek = weekId(new Date(`${week}T12:00:00`).getTime() - 7 * DAY);
  const before = s.reflection(prevWeek);
  const [wentWell, setWentWell] = useState(saved?.wentWell ?? '');
  const [change, setChange] = useState(saved?.change ?? '');
  const [mood, setMood] = useState<number | undefined>(saved?.mood);
  const timer = useRef(0);
  const latest = useRef({ wentWell, change, mood });
  latest.current = { wentWell, change, mood };
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  const commit = () => {
    window.clearTimeout(timer.current);
    const v = latest.current;
    if (!v.wentWell.trim() && !v.change.trim() && v.mood === undefined && !saved) return;
    store.saveReflection({ week, wentWell: v.wentWell.trim(), change: v.change.trim(), mood: v.mood }, Date.now());
    setState('saved');
  };
  const later = () => {
    setState('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(commit, 700);
  };
  useEffect(() => () => {
    if (timer.current) commit();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section class="card panel reflect" aria-label={t('Weekly reflection')}>
      <div class="card-head">
        <h3 class="eyebrow">{t('Look back')}</h3>
        <span class="save-state" aria-live="polite">{state === 'saving' ? t('Saving…') : state === 'saved' || saved ? t('Saved') : ''}</span>
      </div>
      {before?.change?.trim() && (
        <p class="last-aim"><Icon name="sparkle" size={13} /> <span>{t('Last week you wanted to:')} <strong>{before.change}</strong></span></p>
      )}
      <div class="field">
        <span class="flabel" id={`mood-${week}`}>{t('How did the week feel?')}</span>
        <div class="moods" role="radiogroup" aria-labelledby={`mood-${week}`}>
          {MOODS.map((m, i) => (
            <button key={m} type="button" role="radio" aria-checked={mood === i + 1} class={mood === i + 1 ? 'on' : ''} onClick={() => { const next = mood === i + 1 ? undefined : i + 1; setMood(next); latest.current.mood = next; later(); }}>{t(m)}</button>
          ))}
        </div>
      </div>
      <div class="grid2">
        <div class="field">
          <label for={`well-${week}`}>{t('What went well?')}</label>
          <textarea id={`well-${week}`} class="ctl" rows={3} maxLength={500} value={wentWell} placeholder={t('A win, a habit that held, something you finished')} onInput={(e) => { setWentWell(e.currentTarget.value); latest.current.wentWell = e.currentTarget.value; later(); }} onBlur={commit} />
        </div>
        <div class="field">
          <label for={`change-${week}`}>{t('One thing to change next week')}</label>
          <textarea id={`change-${week}`} class="ctl" rows={3} maxLength={500} value={change} placeholder={t('Small and specific. It will be shown to you next week.')} onInput={(e) => { setChange(e.currentTarget.value); latest.current.change = e.currentTarget.value; later(); }} onBlur={commit} />
        </div>
      </div>
    </section>
  );
}
