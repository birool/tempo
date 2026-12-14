import { locale, T, t, tn } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { copyText, saveTextFile } from '../actions';
import { store } from '../app';
import { bestWindow, findings, periodStats, reportText, rotateHours, streak, timeGoalProgress, outcomeProgress, weekId, weekRange, type PeriodStats } from '../core/insights';
import { DAY, HOUR, MIN, addDays, dayChange, fmtDayLong, fmtDuration, fmtTime, startOfDay } from '../core/time';
import { restChecker } from '../core/activities';
import { planFindings, planStats } from '../core/planstats';
import { fmtEstimate } from '../core/tasks';
import { timeByProject } from '../core/projects';
import type { Category, ID } from '../core/types';
import { GoalRow, goalName } from './Goals';
import { catColor } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

const rangeText = (from: number, to: number): string => {
  const a = new Date(from);
  const b = new Date(addDays(to, -1));
  const sameMonth = a.getMonth() === b.getMonth();
  return `${a.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} – ${b.toLocaleDateString(locale(), sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
};

const delta = (cur: number, prev: number | undefined): { text: string; up: boolean } | null => {
  if (prev === undefined) return null;
  const d = cur - prev;
  if (Math.abs(d) < 5 * MIN) return null;
  return { text: `${d > 0 ? '+' : '−'}${fmtDuration(Math.abs(d))}`, up: d > 0 };
};

export function Insights() {
  const s = useData();
  const { report } = useUi();
  const now = useNow(60_000);
  const week = report.mode === 'week';
  const { from, to } = week ? weekRange(report.anchor) : { from: startOfDay(report.anchor), to: addDays(startOfDay(report.anchor), 1) };
  const isCurrent = now >= from && now < to;
  const future = from > now;
  const label = week ? rangeText(from, to) : fmtDayLong(from);
  const headline = week ? (isCurrent ? t('This week') : weekRange(now).from - from === 7 * DAY ? t('Last week') : t('Week')) : isCurrent ? t('Today') : startOfDay(now) - from === DAY ? t('Yesterday') : t('Day');

  const version = s.getVersion();
  const data = useMemo(() => {
    const entries = s.entries();
    const rest = restChecker(s.categories());
    const cur = periodStats(entries, from, to, now, rest);
    // A week still in progress is compared with the same stretch of last week, so it is not judged against a full one.
    const span = week && isCurrent ? Math.min(now, to) - from : to - from;
    const prevFrom = week ? addDays(from, -7) : addDays(from, -1);
    const prev = periodStats(entries, prevFrom, week ? prevFrom + span : from, now, rest);
    const usual = week ? null : periodStats(entries, addDays(from, -7), from, now, rest);
    return { cur, prev, usual, partial: week && isCurrent };
  }, [version, from, to, Math.floor(now / MIN)]); // eslint-disable-line react-hooks/exhaustive-deps

  const catMap = useMemo(() => new Map(s.categories().concat(Object.values(s.snap.categories).filter((c) => c.deleted)).map((c) => [c.id, c] as const)), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cur, prev, usual } = data;
  const finds = useMemo(() => (week ? findings(cur, prev, catMap, true, data.partial) : findings(cur, null, catMap, false)), [cur, prev, catMap, week, data.partial]);
  const streakN = streak(s.entries(), now);

  const go = (by: number) => ui.set({ report: { ...report, anchor: addDays(from, by * (week ? 7 : 1)) + 12 * HOUR } });
  const setMode = (mode: 'week' | 'day') => ui.set({ report: { mode, anchor: mode === 'day' && report.mode === 'week' && isCurrent ? now : report.anchor } });
  const goalLines = (): string[] =>
    s.goals().filter((g) => g.status === 'active').map((g) => {
      const title = goalName(g, s.categories());
      if (g.kind === 'time') {
        const p = timeGoalProgress(g, s.entries(), now);
        return `${title}: ${p.label}`;
      }
      const o = outcomeProgress(g, s.entries(), now);
      return `${title}: ${t('{done}/{total} milestones', { done: o.done, total: o.total })}${o.daysLeft !== null ? `, ${o.daysLeft < 0 ? t('overdue') : t('{n} days left', { n: o.daysLeft })}` : ''}`;
    });
  const buildReport = (): string => reportText({
    title: week ? t('Week in review') : t('Day in review'), range: label, stats: cur, prev: week ? prev : usual && usual.total ? { ...usual, total: usual.total / 7 } : null, categories: catMap, finds,
    goalLines: isCurrent || week ? goalLines() : [], reflection: week ? s.reflection(weekId(from)) : undefined,
  });

  const empty = cur.total === 0;

  return (
    <div class="insights">
      <header class="ins-head">
        <div>
          <h2>{t('Insights')}</h2>
          <p class="sub">{headline} · {label}</p>
        </div>
        <div class="ins-tools">
          <div class="seg-switch" role="radiogroup" aria-label={t('Period')}>
            <button type="button" role="radio" aria-checked={week} class={week ? 'on' : ''} onClick={() => setMode('week')}>{t('Week')}</button>
            <button type="button" role="radio" aria-checked={!week} class={!week ? 'on' : ''} onClick={() => setMode('day')}>{t('Day')}</button>
          </div>
          <div class="day-nav">
            <button type="button" class="icon-btn" aria-label={week ? t('Previous week') : t('Previous day')} onClick={() => go(-1)}><Icon name="left" /></button>
            <button type="button" class="icon-btn" aria-label={week ? t('Next week') : t('Next day')} disabled={isCurrent || future || to > now + (week ? 7 : 1) * DAY} onClick={() => go(1)}><Icon name="right" /></button>
            {!isCurrent && <button type="button" class="btn sm" onClick={() => ui.set({ report: { mode: report.mode, anchor: now } })}>{week ? t('This week') : t('Today')}</button>}
          </div>
          <button type="button" class="btn sm" onClick={() => ui.set({ view: 'log' })}><Icon name="log" size={14} /> {t('Open log')}</button>
          <button type="button" class="btn sm" onClick={() => void copyText(buildReport(), t('Report copied'))} disabled={empty}><Icon name="copy" size={14} /> {t('Copy report')}</button>
          <button type="button" class="btn sm ghost" onClick={() => void saveTextFile(`tempo-${week ? 'week' : 'day'}-${new Date(from).toISOString().slice(0, 10)}.txt`, buildReport(), t('Report saved'))} disabled={empty}><Icon name="download" size={14} /> {t('Save')}</button>
        </div>
      </header>

      <section class="card hero" aria-label={t('Summary')}>
        <div class="hero-main">
          <span class="eyebrow">{t('Tracked')}</span>
          <div class="big xl">{cur.total ? fmtDuration(cur.total) : t('0m')}</div>
          <HeroDelta week={week} cur={cur} prev={prev} usual={usual} partial={data.partial} />
        </div>
        <dl class="hero-stats">
          {week ? <Stat label={t('Days tracked')} value={t('{done} of {total}', { done: cur.trackedDays, total: Math.max(cur.elapsedDays, cur.trackedDays) || 7 })} /> : <Stat label={t('Sessions')} value={String(cur.sessions)} />}
          {week && <Stat label={t('Sessions')} value={String(cur.sessions)} />}
          {cur.rest >= 30 * MIN && <Stat label={t('Awake')} value={fmtDuration(cur.awake)} />}
          {cur.rest >= 30 * MIN && <Stat label={t('Rest')} value={fmtDuration(cur.rest)} />}
          <Stat label={t('Breaks')} value={cur.breaks >= MIN ? fmtDuration(cur.breaks) : '–'} />
          <Stat label={t('Streak')} value={streakN ? tn(streakN, '{n} day', '{n} days') : '–'} />
        </dl>
        {cur.byCategory.length > 0 && (
          <div class="hero-bar">
            <div class="stack" role="img" aria-label={t('Time by category: {join}', { join: cur.byCategory.map((c) => `${nameOf(catMap, c.categoryId)} ${fmtDuration(c.ms)}`).join(', ') })}>
              {cur.byCategory.map((c) => <span key={c.categoryId ?? 'none'} style={{ flex: c.ms, background: catColor(c.categoryId ? catMap.get(c.categoryId) : undefined) }} title={t('{nameOf} {fmtDuration}', { nameOf: nameOf(catMap, c.categoryId), fmtDuration: fmtDuration(c.ms) })} />)}
            </div>
          </div>
        )}
      </section>

      {empty ? (
        <div class="card empty">
          <strong>{future ? t('This period has not started') : t('Nothing tracked in this period')}</strong>
          {future ? t('Come back later.') : t('Start the timer on Today, or add what you already did. Your report builds itself from that.')}
        </div>
      ) : (
        <div class="ins-grid">
          <section class="card panel" aria-label={t('What stood out')}>
            <h3 class="eyebrow">{t('What stood out')}</h3>
            <ul class="finds">
              {finds.map((f) => (
                <li key={f.id} class={f.tone}><i aria-hidden="true" /><span>{f.text}</span></li>
              ))}
            </ul>
          </section>

          <section class="card panel" aria-label={t('Where it went')}>
            <h3 class="eyebrow">{cur.rest >= 30 * MIN ? t('Where your waking time went') : t('Where it went')}</h3>
            <CategoryBars cur={cur} prev={week ? prev : null} catMap={catMap} />
            {cur.rest >= 30 * MIN && <p class="sub small rest-note">{(cur.awake > 0 ? t('Rest, kept apart: {fmtDuration} · {pct}% of everything tracked', { fmtDuration: fmtDuration(cur.rest), pct: Math.round((cur.rest / cur.total) * 100) }) : t('Rest, kept apart: {fmtDuration}', { fmtDuration: fmtDuration(cur.rest) }))}</p>}
            {cur.byWork.length > 0 && (
              <>
                <h4 class="sub-h">{t('Biggest activities')}</h4>
                <ul class="works">
                  {cur.byWork.slice(0, 5).map((w) => (
                    <li key={w.key}>
                      <span class="swatch" style={{ background: catColor(w.categoryId ? catMap.get(w.categoryId) : undefined) }} />
                      <span class="nm">{w.title}</span>
                      <span class="v">{fmtDuration(w.ms)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section class="card panel wide-2" aria-label={t('Rhythm')}>
            <h3 class="eyebrow">{week ? t('Rhythm of the week') : t('Rhythm of the day')}{cur.rest >= 30 * MIN ? ' · awake' : ''}</h3>
            {week && <DayBars cur={cur} catMap={catMap} now={now} />}
            <HourStrip hours={cur.hours} />
          </section>

          {!week && <SessionList from={from} to={to} catMap={catMap} now={now} />}
        </div>
      )}

      {!future && <PlanReview from={from} to={to} week={week} isCurrent={isCurrent} now={now} />}
      {!future && <ProjectTime from={from} to={to} now={now} />}
      <GoalsSection />
      {week && !future && <ReflectionCard key={weekId(from)} week={weekId(from)} />}
    </div>
  );
}

/** Where the time went by project, with the share of all tracked time that belonged to a project at all. */
function ProjectTime({ from, to, now }: { from: number; to: number; now: number }) {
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
function PlanReview({ from, to, week, isCurrent, now }: { from: number; to: number; week: boolean; isCurrent: boolean; now: number }) {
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

const nameOf = (m: Map<ID, Category>, id: ID | null): string => (id ? m.get(id)?.name ?? t('Uncategorised') : t('No category'));

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div class="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function HeroDelta({ week, cur, prev, usual, partial }: { week: boolean; cur: PeriodStats; prev: PeriodStats; usual: PeriodStats | null; partial: boolean }) {
  let base: number | null = null;
  let words = '';
  if (week) {
    if (prev.total >= HOUR) {
      base = prev.total;
      words = partial ? t('at this point last week') : t('than the week before');
    }
  } else if (usual && usual.total >= HOUR) {
    base = usual.total / 7;
    words = t('than your recent daily average');
  }
  if (base === null) return <p class="sub">{cur.total ? t('Nothing earlier to compare with yet.') : ''}</p>;
  const d = delta(cur.total, base);
  return (
    <p class="sub hero-delta">
      {d ? <><strong class={d.up ? 'up' : 'down'}>{d.text}</strong> {words}</> : t('About the same as {words}', { words: words.replace(/^than /, '') })}
    </p>
  );
}

function CategoryBars({ cur, prev, catMap }: { cur: PeriodStats; prev: PeriodStats | null; catMap: Map<ID, Category> }) {
  const max = Math.max(1, ...cur.byCategory.map((c) => c.ms));
  const before = new Map((prev?.byCategory ?? []).map((c) => [c.categoryId, c.ms]));
  return (
    <ul class="catbars">
      {cur.byCategory.slice(0, 8).map((c) => {
        const d = prev && prev.total >= HOUR ? delta(c.ms, before.get(c.categoryId) ?? 0) : null;
        const cat = c.categoryId ? catMap.get(c.categoryId) : undefined;
        return (
          <li key={c.categoryId ?? 'none'}>
            <div class="cb-top">
              <span class="swatch" style={{ background: catColor(cat) }} />
              <span class="nm">{nameOf(catMap, c.categoryId)}</span>
              {d && <span class={`cb-delta ${d.up ? 'up' : 'down'}`} title={t('Compared with last week')}>{d.text}</span>}
              <span class="v">{fmtDuration(c.ms)}</span>
              <span class="pc">{Math.round((c.ms / Math.max(1, cur.awake)) * 100)}%</span>
            </div>
            <div class="cb-track"><span style={{ width: `${Math.max(2, (c.ms / max) * 100)}%`, background: catColor(cat) }} /></div>
          </li>
        );
      })}
    </ul>
  );
}

function DayBars({ cur, catMap, now }: { cur: PeriodStats; catMap: Map<ID, Category>; now: number }) {
  const max = Math.max(HOUR, ...cur.days.map((d) => d.ms));
  return (
    <div class="daybars" role="group" aria-label={t('Time per day')}>
      {cur.days.map((d) => {
        const label = new Date(d.day).toLocaleDateString(locale(), { weekday: 'short' });
        const parts = [...d.byCategory.entries()].sort((a, b) => b[1] - a[1]);
        const future = d.day > now;
        return (
          <button key={d.day} type="button" class={`dcol${d.day === startOfDay(now) ? ' today' : ''}`} disabled={future} aria-label={t('{label}, {v}. Open this day.', { label, v: d.ms ? t('{time} awake', { time: fmtDuration(d.ms) }) : d.rest ? t('only rest tracked') : t('nothing tracked') })} onClick={() => ui.set({ report: { mode: 'day', anchor: d.day + 12 * HOUR } })}>
            <span class="dval">{d.ms ? (d.ms / HOUR).toFixed(1) : '–'}</span>
            <span class="dtrack">
              <span class="dstack" style={{ height: `${d.ms ? Math.max(4, (d.ms / max) * 100) : 0}%` }}>
                {parts.map(([id, ms]) => <i key={id ?? 'none'} style={{ flex: ms, background: catColor(id ? catMap.get(id) : undefined) }} />)}
              </span>
            </span>
            <span class="dday">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function HourStrip({ hours }: { hours: number[] }) {
  // Listed from the hour the day starts, so a night owl's evening is not split across the two ends of the strip.
  const shiftH = Math.floor(dayChange() / 60);
  const rot = rotateHours(hours, shiftH);
  const clock = (i: number): number => (i + shiftH) % 24;
  const max = Math.max(1, ...rot);
  const win = bestWindow(rot);
  const first = Math.max(0, rot.findIndex((v) => v > 0) - 1);
  const lastIdx = rot.length - 1 - [...rot].reverse().findIndex((v) => v > 0);
  const lo = Math.min(first, 6);
  const hi = Math.max(lastIdx + 1, 20);
  const shown = rot.map((v, i) => ({ v, i })).filter(({ i }) => i >= lo && i <= hi);
  const p = (h: number) => String(h).padStart(2, '0');
  return (
    <div class="hours">
      <h4 class="sub-h">{t('By hour of day')}</h4>
      <div class="hstrip" role="img" aria-label={win ? t('Most active between {from}:00 and {to}:00', { from: p(clock(win.start)), to: p(clock(win.end)) }) : t('Time by hour of the day')}>
        {shown.map(({ v, i }) => (
          <span key={i} class={win && i >= win.start && i < win.end ? 'best' : ''} title={t('{p}:00 · {fmtDuration}', { p: p(clock(i)), fmtDuration: fmtDuration(v) })}>
            <i style={{ opacity: v ? 0.18 + 0.82 * (v / max) : 0.06 }} />
            {clock(i) % 3 === 0 && <em>{p(clock(i))}</em>}
          </span>
        ))}
      </div>
      {win && <p class="sub small">{t('Your busiest stretch while awake: {p}:00 to {p2}:00.', { p: p(clock(win.start)), p2: p(clock(win.end)) })}</p>}
    </div>
  );
}

function SessionList({ from, to, catMap, now }: { from: number; to: number; catMap: Map<ID, Category>; now: number }) {
  const s = useData();
  const list = s.entries().filter((e) => e.start < to && (e.end ?? now) > from).sort((a, b) => (b.end ?? now) - b.start - ((a.end ?? now) - a.start)).slice(0, 6);
  if (!list.length) return null;
  return (
    <section class="card panel wide-2" aria-label={t('Longest sessions')}>
      <h3 class="eyebrow">{t('Longest sessions')}</h3>
      <ul class="works sessions">
        {list.map((e) => (
          <li key={e.id}>
            <span class="swatch" style={{ background: catColor(e.categoryId ? catMap.get(e.categoryId) : undefined) }} />
            <button type="button" class="nm linkish" onClick={() => ui.openEntry(e)}>{e.title || nameOf(catMap, e.categoryId)}</button>
            <span class="sub small">{fmtTime(e.start)}</span>
            <span class="v">{fmtDuration(((e.end ?? now) - e.start))}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- goals ---------- */

function GoalsSection() {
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

function ReflectionCard({ week }: { week: string }) {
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
