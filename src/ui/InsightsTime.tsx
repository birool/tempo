import { T, locale, t, tn } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { activitiesInPeriod, activityResolver, clockOf, type ActivityStats, type Trend } from '../core/activityintel';
import { comparisonRows, fmtPct, type ComparisonRow, type Granularity, type Range } from '../core/compare';
import { distribution, isInformative, longestSessions, type DistRow, type GroupBy } from '../core/distribution';
import { restChecker } from '../core/activities';
import type { Analysis } from '../core/smartinsights';
import { fmtDuration } from '../core/time';
import type { Category, ID } from '../core/types';
import { SessionList, Spark, nameOf } from './InsightParts';
import { catColor } from './helpers';
import { useData } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

/** The Time tab: comparisons, how time divides with a way down to sessions, and what the history says about each activity. */

interface Props {
  analysis: Analysis;
  g: Granularity;
  range: Range;
  now: number;
  catMap: Map<ID, Category>;
}

/* ---------- comparisons ---------- */

const AGAINST: Record<ComparisonRow['against'], [string, string]> = {
  yesterday: [T('compared with yesterday'), T('compared with yesterday at this time')],
  'last-week': [T('compared with last week'), T('compared with last week at this point')],
  'last-month': [T('compared with last month'), T('compared with last month at this point')],
  'same-weekday': [T('compared with your usual {weekday}'), T('compared with your usual {weekday} by this time')],
  'usual-week': [T('compared with your usual week'), T('compared with your usual week at this point')],
  'usual-month': [T('compared with your usual month'), T('compared with your usual month at this point')],
};

export const againstText = (r: ComparisonRow, anchor: number): string =>
  t(AGAINST[r.against][r.partial ? 1 : 0], { weekday: new Date(anchor).toLocaleDateString(locale(), { weekday: 'long' }) });

/** "+1h 20m (+23%) compared with last week", or that nothing changed. */
export function DeltaText({ row, anchor }: { row: ComparisonRow; anchor: number }) {
  const d = row.d;
  const pct = fmtPct(d);
  const against = againstText(row, anchor);
  if (d.direction === 'flat') return <span>{t('No real change {against}', { against })}</span>;
  return (
    <span>
      <strong class={d.direction === 'up' ? 'up' : 'down'}>{d.diff > 0 ? '+' : '−'}{fmtDuration(Math.abs(d.diff))}</strong>
      {pct ? ` (${pct})` : ''} {against}
    </span>
  );
}

export function coverageText(c: NonNullable<ComparisonRow['coverage']>): string {
  return t('Fewer days were tracked in one of these periods ({cur} of {curOf} now, {prev} of {prevOf} before), so the totals are not like for like.', { cur: c.curDays, curOf: c.curElapsed, prev: c.prevDays, prevOf: c.prevElapsed });
}

function Comparisons({ g, range, now }: Pick<Props, 'g' | 'range' | 'now'>) {
  const s = useData();
  const version = s.getVersion();
  const rows = useMemo(() => comparisonRows(s.entries(), g, range, now, restChecker(s.categories())).rows, [version, g, range.from, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section class="card panel" aria-label={t('Compared with earlier')}>
      <h3 class="eyebrow">{t('Compared with earlier')}</h3>
      {rows.length === 0 ? (
        <p class="sub">{t('There is not enough earlier tracking to compare with yet.')}</p>
      ) : (
        <ul class="cmp-rows">
          {rows.map((r) => (
            <li key={r.id}>
              <div class="cmp-main"><DeltaText row={r} anchor={range.from} /></div>
              <div class="sub small mono">{fmtDuration(r.d.cur)} · {fmtDuration(r.d.prev)}{r.basis > 1 ? ` · ${t('average of {n}', { n: r.basis })}` : ''}</div>
              {r.coverage && <p class="cmp-warn small"><Icon name="alert" size={13} /> {coverageText(r.coverage)}</p>}
            </li>
          ))}
        </ul>
      )}
      <p class="sub small">{t('Only waking time is compared. A period still in progress is set against the same stretch of the earlier one.')}</p>
    </section>
  );
}

/* ---------- distribution ---------- */

const BY: { id: GroupBy; label: string }[] = [
  { id: 'category', label: T('Category') },
  { id: 'activity', label: T('Activity') },
  { id: 'project', label: T('Project') },
  { id: 'task', label: T('Task') },
];

function Distribution({ analysis, range, now, catMap }: Pick<Props, 'analysis' | 'range' | 'now' | 'catMap'>) {
  const s = useData();
  const version = s.getVersion();
  const focus = ui.state.report.focus ?? null;
  const [by, setBy] = useState<GroupBy>('category');
  const [open, setOpen] = useState<string | null>(focus);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus) { setBy('category'); setOpen(focus); ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, [focus]);

  const data = useMemo(() => {
    const cats = s.categories();
    const input = {
      entries: s.entries(), tasks: Object.values(s.snap.tasks ?? {}).filter((x) => !x.deleted), projects: s.projects(), from: range.from, to: range.to, now,
      isRest: restChecker(cats), resolve: activityResolver(cats), categoryName: (id: ID | null) => nameOf(catMap, id),
      labels: { noProject: t('Not in a project'), noTask: t('Not linked to a task'), untitled: t('No title') },
    };
    return Object.fromEntries(BY.map((b) => [b.id, distribution(b.id, input)])) as Record<GroupBy, ReturnType<typeof distribution>>;
  }, [version, range.from, range.to, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps

  const { rows, awake } = data[by];
  const usable = BY.filter((b) => b.id === 'category' || b.id === 'activity' || isInformative(data[b.id].rows));
  const max = rows[0]?.ms ?? 1;

  return (
    <section class="card panel" aria-label={t('How time divides')} ref={ref}>
      <div class="card-head">
        <h3 class="eyebrow">{t('How time divides')}</h3>
        <div class="seg-switch small" role="radiogroup" aria-label={t('Group by')}>
          {usable.map((b) => <button key={b.id} type="button" role="radio" aria-checked={by === b.id} class={by === b.id ? 'on' : ''} onClick={() => { setBy(b.id); setOpen(null); }}>{t(b.label)}</button>)}
        </div>
      </div>
      {rows.length === 0 ? <p class="sub">{t('Nothing to divide in this period.')}</p> : (
        <ul class="dist">
          {rows.map((r) => (
            <li key={r.key} class={open === r.key ? 'open' : ''}>
              <button type="button" class="dist-row" aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}>
                <span class="swatch" style={{ background: catColor(r.categoryId ? catMap.get(r.categoryId) : undefined) }} />
                <span class="nm">{r.label}</span>
                <span class="mono v">{fmtDuration(r.ms)}</span>
                <span class="mono pc">{Math.round(r.share * 100)}%</span>
                <Icon name={open === r.key ? 'up' : 'down'} size={14} />
                <span class="pbar"><span style={{ width: `${Math.max(2, Math.round((r.ms / max) * 100))}%`, background: catColor(r.categoryId ? catMap.get(r.categoryId) : undefined) }} /></span>
              </button>
              {open === r.key && <RowDetail row={r} awake={awake} catMap={catMap} now={now} />}
            </li>
          ))}
        </ul>
      )}
      <p class="sub small">{t('Percentages are shares of waking time that was tracked. Rest is left out, and untracked time is not counted.')}</p>
    </section>
  );
}

function RowDetail({ row, catMap, now }: { row: DistRow; awake: number; catMap: Map<ID, Category>; now: number }) {
  return (
    <div class="dist-detail">
      <p class="sub small">{tn(row.sessions, '{n} session', '{n} sessions')} · {tn(row.days, '{n} day', '{n} days')}</p>
      {row.children.length > 0 ? (
        <ul class="works">
          {row.children.map((c) => (
            <li key={c.key}>
              <span class="swatch" style={{ background: catColor(c.categoryId ? catMap.get(c.categoryId) : undefined) }} />
              {c.activityKey
                ? <button type="button" class="nm linkish" onClick={() => ui.set({ report: { ...ui.state.report, tab: 'time', activity: c.activityKey, focus: null } })}>{c.label}</button>
                : <span class="nm">{c.label}</span>}
              <span class="sub small">{tn(c.sessions, '{n} session', '{n} sessions')}</span>
              <span class="v">{fmtDuration(c.ms)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <SessionList entries={row.entries.slice(0, 6)} catMap={catMap} now={now} title={t('Sessions')} />
      )}
      {row.children.length === 0 && row.entries.length > 6 && <p class="sub small">{t('and {n} more', { n: row.entries.length - 6 })}</p>}
      <div class="row-actions">
        {row.activityKey && <button type="button" class="btn sm ghost" onClick={() => ui.set({ report: { ...ui.state.report, tab: 'time', activity: row.activityKey, focus: null } })}>{t('About this activity')} <Icon name="right" size={13} /></button>}
        {row.projectId && <button type="button" class="btn sm ghost" onClick={() => ui.openProject(row.projectId as ID)}>{t('Open project')} <Icon name="right" size={13} /></button>}
        {row.taskId && <button type="button" class="btn sm ghost" onClick={() => ui.openTask(row.taskId as ID)}>{t('Open task')} <Icon name="right" size={13} /></button>}
      </div>
    </div>
  );
}

/* ---------- activities ---------- */

const TREND_LABEL: Record<Trend, string> = {
  rising: T('More often'), falling: T('Less often'), steady: T('Steady'), new: T('New'), faded: T('Gone quiet'), unclear: T('Too early to say'),
};

export function TrendBadge({ trend }: { trend: Trend }) {
  if (trend === 'unclear') return null;
  return <span class={`trend ${trend}`}>{t(TREND_LABEL[trend])}</span>;
}

function trendText(a: ActivityStats): string {
  const v = { recent: a.recentDays, prior: a.priorDays };
  switch (a.trend) {
    case 'rising': return t('More frequent lately: {recent} days in the last four weeks, against {prior} in the four before.', v);
    case 'falling': return t('Less frequent lately: {recent} days in the last four weeks, against {prior} in the four before.', v);
    case 'steady': return t('About as often as before: {recent} days in the last four weeks, {prior} in the four before.', v);
    case 'new': return t('New: first seen in the last four weeks, on {recent} days.', v);
    case 'faded': return t('Not seen in the last four weeks. It was on {prior} days in the four before.', v);
    default: return t('Too few tracked days to say whether this is changing.');
  }
}

export function ActivityDetail({ stat, now, catMap, onClose }: { stat: ActivityStats | undefined; name?: string; now: number; catMap: Map<ID, Category>; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [stat?.key]);
  if (!stat) {
    return (
      <section class="card panel act-detail" ref={ref}>
        <div class="card-head"><h3 class="eyebrow">{t('About this activity')}</h3><button type="button" class="icon-btn" aria-label={t('Close')} onClick={onClose}><Icon name="x" /></button></div>
        <p class="sub">{t('No sessions of this activity in the last 12 weeks.')}</p>
      </section>
    );
  }
  const u = stat.usual;
  return (
    <section class="card panel act-detail" ref={ref} aria-label={stat.name}>
      <div class="card-head">
        <h3 class="eyebrow"><span class="swatch" style={{ background: catColor(stat.categoryId ? catMap.get(stat.categoryId) : undefined) }} /> {stat.name}</h3>
        <button type="button" class="icon-btn" aria-label={t('Close')} onClick={onClose}><Icon name="x" /></button>
      </div>
      <p class="sub small">{t('Over the last 12 weeks. A session counts on the day it started.')}</p>
      <dl class="act-stats">
        <div><dt>{t('Total time')}</dt><dd>{fmtDuration(stat.totalMs)}</dd></div>
        <div><dt>{t('Sessions')}</dt><dd>{stat.sessions}</dd></div>
        <div><dt>{t('Active days')}</dt><dd>{stat.days}</dd></div>
        <div><dt>{t('Average session')}</dt><dd>{fmtDuration(stat.avgMs)}</dd></div>
        <div><dt>{t('Median session')}</dt><dd>{fmtDuration(stat.medianMs)}</dd></div>
        <div><dt>{t('Frequency')}</dt><dd>{t('{n} days a week', { n: Math.round(stat.daysPerWeek * 10) / 10 })}</dd></div>
        <div><dt>{t('Usual time')}</dt><dd>{u ? `${t(u.part === 'morning' ? T('morning') : u.part === 'afternoon' ? T('afternoon') : u.part === 'evening' ? T('evening') : T('night'))}, ${clockOf(u.around)}` : t('No clear time')}</dd></div>
      </dl>
      <div class="act-trend">
        <TrendBadge trend={stat.trend} />
        <p>{trendText(stat)}</p>
      </div>
      <div class="act-spark">
        <Spark values={stat.weekly.map((w) => w.days)} max={7} label={t('Active days per week, oldest first: {v}', { v: stat.weekly.map((w) => w.days).join(', ') })} />
        <span class="sub small">{t('Active days per week, last 12 weeks')}</span>
      </div>
      <h4 class="sub-h">{t('Latest sessions')}</h4>
      <SessionList entries={stat.entries.slice(0, 6)} catMap={catMap} now={now} />
    </section>
  );
}

function Activities({ analysis, range, now, catMap }: Pick<Props, 'analysis' | 'range' | 'now' | 'catMap'>) {
  const s = useData();
  const version = s.getVersion();
  const selected = ui.state.report.activity ?? null;
  const list = useMemo(() => {
    const cats = s.categories();
    return activitiesInPeriod(s.entries(), range.from, range.to, now, activityResolver(cats), restChecker(cats));
  }, [version, range.from, range.to, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const [all, setAll] = useState(false);
  const close = () => ui.set({ report: { ...ui.state.report, activity: null } });
  const shown = all ? list : list.slice(0, 6);
  return (
    <>
      {selected && <ActivityDetail stat={analysis.activities.get(selected)} now={now} catMap={catMap} onClose={close} />}
      <section class="card panel" aria-label={t('Activities')}>
        <h3 class="eyebrow">{t('Activities')}</h3>
        {list.length === 0 ? <p class="sub">{t('No titled activities in this period.')}</p> : (
          <ul class="act-list">
            {shown.map((a) => {
              const h = analysis.activities.get(a.key);
              return (
                <li key={a.key}>
                  <button type="button" class={`act-row${selected === a.key ? ' on' : ''}`} onClick={() => ui.set({ report: { ...ui.state.report, activity: selected === a.key ? null : a.key, focus: null } })}>
                    <span class="swatch" style={{ background: catColor(a.categoryId ? catMap.get(a.categoryId) : undefined) }} />
                    <span class="nm">{a.name}</span>
                    {h && <TrendBadge trend={h.trend} />}
                    <span class="sub small">{tn(a.sessions, '{n} session', '{n} sessions')}</span>
                    <span class="mono v">{fmtDuration(a.ms)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {list.length > 6 && <button type="button" class="btn sm ghost" onClick={() => setAll(!all)}>{all ? t('Show fewer') : t('Show all {n}', { n: list.length })}</button>}
      </section>
    </>
  );
}

export function TimeTab({ analysis, g, range, now, catMap }: Props) {
  const s = useData();
  const version = s.getVersion();
  const longest = useMemo(() => longestSessions(s.entries(), range.from, range.to, now, restChecker(s.categories())), [version, range.from, range.to, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div class="ins-grid">
      <Comparisons g={g} range={range} now={now} />
      <Distribution analysis={analysis} range={range} now={now} catMap={catMap} />
      <Activities analysis={analysis} range={range} now={now} catMap={catMap} />
      {longest.length > 0 && (
        <section class="card panel" aria-label={t('Longest sessions')}>
          <h3 class="eyebrow">{t('Longest sessions')}</h3>
          <SessionList entries={longest} catMap={catMap} now={now} />
        </section>
      )}
    </div>
  );
}

