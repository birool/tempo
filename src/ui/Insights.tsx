import { T, t, tn } from '../i18n';
import { useMemo } from 'preact/hooks';
import { copyText, saveTextFile } from '../actions';
import { restChecker } from '../core/activities';
import { comparisonRows, isCurrent as inRange, rangeOf, shiftRange, type Granularity } from '../core/compare';
import { longestSessions } from '../core/distribution';
import { findings, outcomeProgress, reportText, streak, timeGoalProgress, weekId, type Finding } from '../core/insights';
import { analyze } from '../core/smartinsights';
import { DAY, HOUR, MIN, fmtDayLong, fmtDuration, startOfDay } from '../core/time';
import { goalName } from './Goals';
import { InsightCard, NotEnough, QualityNote } from './InsightCards';
import { CategoryBars, DayBars, HourStrip, MonthGrid, SessionList, Stat, monthText, nameOf, rangeText } from './InsightParts';
import { GoalsSection, PlanReview, ProjectTime, ReflectionCard } from './InsightsGoals';
import { PatternsTab } from './InsightsPatterns';
import { DeltaText, TimeTab, coverageText } from './InsightsTime';
import { catColor } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ui, type ReportMode, type ReportTab } from './ui-state';

const TABS: { id: ReportTab; label: string }[] = [
  { id: 'overview', label: T('Overview') },
  { id: 'time', label: T('Time') },
  { id: 'patterns', label: T('Patterns') },
  { id: 'goals', label: T('Goals') },
];

const MODES: { id: ReportMode; label: string }[] = [
  { id: 'day', label: T('Day') },
  { id: 'week', label: T('Week') },
  { id: 'month', label: T('Month') },
];

export function Insights() {
  const s = useData();
  const { report } = useUi();
  const now = useNow(60_000);
  const g: Granularity = report.mode;
  const tab: ReportTab = report.tab ?? 'overview';
  const range = rangeOf(g, report.anchor);
  const { from, to } = range;
  const isCurrent = inRange(range, now);
  const future = from > now;
  const label = g === 'week' ? rangeText(from, to) : g === 'month' ? monthText(from) : fmtDayLong(from);
  const thisRange = rangeOf(g, now);
  const headline =
    g === 'week' ? (isCurrent ? t('This week') : thisRange.from - from === 7 * DAY ? t('Last week') : t('Week'))
    : g === 'month' ? (isCurrent ? t('This month') : shiftRange('month', thisRange, -1).from === from ? t('Last month') : t('Month'))
    : isCurrent ? t('Today') : startOfDay(now) - from === DAY ? t('Yesterday') : t('Day');

  const version = s.getVersion();
  const catMap = useMemo(() => new Map(s.categories().concat(Object.values(s.snap.categories).filter((c) => c.deleted)).map((c) => [c.id, c] as const)), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const minute = Math.floor(now / MIN);
  const analysis = useMemo(
    () => analyze({ entries: s.entries(), tasks: Object.values(s.snap.tasks ?? {}).filter((x) => !x.deleted), goals: s.goals(), projects: s.projects(), categories: s.categories(), g, range: { from, to }, now }),
    [version, g, from, to, minute], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const rows = useMemo(() => comparisonRows(s.entries(), g, { from, to }, now, restChecker(s.categories())).rows, [version, g, from, to, minute]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cur, prev, partial } = analysis;
  const finds = useMemo(() => (g === 'day' ? findings(cur, null, catMap, false) : findings(cur, prev, catMap, true, partial)), [cur, prev, catMap, g, partial]);
  const streakN = streak(s.entries(), now);
  const longest = useMemo(() => (g === 'day' ? longestSessions(s.entries(), from, to, now, restChecker(s.categories())) : []), [version, g, from, to, minute]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (by: number) => ui.set({ report: { ...report, anchor: shiftRange(g, range, by).from + 12 * HOUR, activity: null, focus: null } });
  const setMode = (mode: ReportMode) => ui.set({ report: { ...report, mode, anchor: mode === 'day' && isCurrent ? now : report.anchor, activity: null, focus: null } });
  const setTab = (next: ReportTab) => ui.set({ report: { ...report, tab: next, activity: null, focus: null } });

  const goalLines = (): string[] =>
    s.goals().filter((x) => x.status === 'active').map((x) => {
      const title = goalName(x, s.categories());
      if (x.kind === 'time') return `${title}: ${timeGoalProgress(x, s.entries(), now).label}`;
      const o = outcomeProgress(x, s.entries(), now);
      return `${title}: ${t('{done}/{total} milestones', { done: o.done, total: o.total })}${o.daysLeft !== null ? `, ${o.daysLeft < 0 ? t('overdue') : t('{n} days left', { n: o.daysLeft })}` : ''}`;
    });
  const buildReport = (): string => {
    const smart: Finding[] = analysis.insights.slice(0, 3).map((i) => ({ id: i.id, tone: 'tip', text: i.suggestion ? `${i.observed} ${i.suggestion}` : i.observed }));
    return reportText({
      title: g === 'week' ? t('Week in review') : g === 'month' ? t('Month in review') : t('Day in review'), range: label, stats: cur, prev: g === 'day' ? null : prev,
      categories: catMap, finds: [...finds, ...smart], goalLines: isCurrent || g !== 'day' ? goalLines() : [], reflection: g === 'week' ? s.reflection(weekId(from)) : undefined,
    });
  };
  const empty = cur.total === 0;
  const [top, ...rest] = analysis.insights;
  const primary = rows[0];
  const usual = rows.find((r) => r.id === 'usual');
  const noun = g === 'week' ? t('week') : g === 'month' ? t('month') : t('day');

  return (
    <div class="insights">
      <header class="ins-head">
        <div>
          <h2>{t('Insights')}</h2>
          <p class="sub">{headline} · {label}</p>
        </div>
        <div class="ins-tools">
          <div class="seg-switch" role="radiogroup" aria-label={t('Period')}>
            {MODES.map((m) => <button key={m.id} type="button" role="radio" aria-checked={g === m.id} class={g === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>{t(m.label)}</button>)}
          </div>
          <div class="day-nav">
            <button type="button" class="icon-btn" aria-label={t('Previous {unit}', { unit: noun })} onClick={() => go(-1)}><Icon name="left" /></button>
            <button type="button" class="icon-btn" aria-label={t('Next {unit}', { unit: noun })} disabled={isCurrent || future} onClick={() => go(1)}><Icon name="right" /></button>
            {!isCurrent && <button type="button" class="btn sm" onClick={() => ui.set({ report: { ...report, anchor: now, activity: null, focus: null } })}>{g === 'week' ? t('This week') : g === 'month' ? t('This month') : t('Today')}</button>}
          </div>
          <button type="button" class="btn sm" onClick={() => ui.set({ view: 'log' })}><Icon name="log" size={14} /> {t('Open log')}</button>
          <button type="button" class="btn sm" onClick={() => void copyText(buildReport(), t('Report copied'))} disabled={empty}><Icon name="copy" size={14} /> {t('Copy report')}</button>
          <button type="button" class="btn sm ghost" onClick={() => void saveTextFile(`tempo-${g}-${new Date(from).toISOString().slice(0, 10)}.txt`, buildReport(), t('Report saved'))} disabled={empty}><Icon name="download" size={14} /> {t('Save')}</button>
        </div>
      </header>

      <section class="card hero" aria-label={t('Summary')}>
        <div class="hero-main">
          <span class="eyebrow">{t('Tracked')}</span>
          <div class="big xl">{cur.total ? fmtDuration(cur.total) : t('0m')}</div>
          {primary && !empty && (
            <div class="hero-delta">
              <DeltaText row={primary} anchor={from} />
              {usual && <div class="sub small"><DeltaText row={usual} anchor={from} /></div>}
              {primary.coverage && <p class="cmp-warn small"><Icon name="alert" size={13} /> {coverageText(primary.coverage)}</p>}
            </div>
          )}
        </div>
        <dl class="hero-stats">
          {g !== 'day' && <Stat label={t('Days tracked')} value={t('{done} of {total}', { done: cur.trackedDays, total: Math.max(cur.elapsedDays, cur.trackedDays) || (g === 'week' ? 7 : 30) })} />}
          <Stat label={t('Sessions')} value={String(cur.sessions)} />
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

      <QualityNote q={analysis.quality} awake={cur.awake} />

      <div class="ins-tabs" role="tablist" aria-label={t('Report sections')}>
        {TABS.map((x) => <button key={x.id} type="button" role="tab" id={`tab-${x.id}`} aria-selected={tab === x.id} aria-controls="ins-panel" tabIndex={tab === x.id ? 0 : -1} class={tab === x.id ? 'on' : ''} onClick={() => setTab(x.id)}>{t(x.label)}</button>)}
      </div>

      <div id="ins-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {empty && tab !== 'goals' ? (
          <div class="card empty">
            <strong>{future ? t('This period has not started') : t('Nothing tracked in this period')}</strong>
            {future ? t('Come back later.') : t('Start the timer on Today, or add what you already did. Your report builds itself from that.')}
          </div>
        ) : tab === 'overview' ? (
          <div class="ins-grid">
            {top ? (
              <section class="wide-2" aria-label={t('The most useful insight')}>
                <InsightCard i={top} featured />
              </section>
            ) : analysis.sufficiency.level !== 'ok' ? (
              <div class="wide-2"><NotEnough trackedDays={analysis.sufficiency.trackedDays} need={7} /></div>
            ) : (
              <section class="card panel wide-2" aria-label={t('What stood out')}>
                <h3 class="eyebrow">{t('What stood out')}</h3>
                {finds.length ? <ul class="finds">{finds.map((f) => <li key={f.id} class={f.tone}><i aria-hidden="true" /><span>{f.text}</span></li>)}</ul> : <p class="sub">{t('Nothing stands out against your usual pattern. That is fine: it means this period was ordinary.')}</p>}
              </section>
            )}

            <section class="card panel" aria-label={t('Where it went')}>
              <div class="card-head">
                <h3 class="eyebrow">{cur.rest >= 30 * MIN ? t('Where your waking time went') : t('Where it went')}</h3>
                <button type="button" class="btn sm ghost" onClick={() => setTab('time')}>{t('Break it down')} <Icon name="right" size={13} /></button>
              </div>
              <CategoryBars cur={cur} prev={g === 'day' ? null : prev} catMap={catMap} limit={5} against={g === 'month' ? t('Compared with last month') : t('Compared with last week')} onPick={(id) => ui.set({ report: { ...report, tab: 'time', focus: id ?? 'none', activity: null } })} />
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

            <section class="card panel" aria-label={t('Rhythm')}>
              <h3 class="eyebrow">{g === 'week' ? t('Rhythm of the week') : g === 'month' ? t('Rhythm of the month') : t('Rhythm of the day')}{cur.rest >= 30 * MIN ? ` · ${t('awake')}` : ''}</h3>
              {g === 'week' && <DayBars cur={cur} catMap={catMap} now={now} />}
              {g === 'month' && <MonthGrid cur={cur} now={now} />}
              {g !== 'month' && <HourStrip hours={cur.hours} />}
              {g === 'day' && longest.length > 0 && (
                <>
                  <h4 class="sub-h">{t('Longest sessions')}</h4>
                  <SessionList entries={longest} catMap={catMap} now={now} />
                </>
              )}
            </section>

            {rest.length > 0 && (
              <section class="wide-2 icards" aria-label={t('More insights')}>
                <h3 class="eyebrow">{t('More from your history')}</h3>
                {rest.slice(0, 3).map((i) => <InsightCard key={i.id} i={i} />)}
                {rest.length > 3 && (
                  <details class="more-insights">
                    <summary>{t('Show {n} more', { n: rest.length - 3 })}</summary>
                    {rest.slice(3).map((i) => <InsightCard key={i.id} i={i} />)}
                  </details>
                )}
              </section>
            )}
          </div>
        ) : tab === 'time' ? (
          <TimeTab analysis={analysis} g={g} range={range} now={now} catMap={catMap} />
        ) : tab === 'patterns' ? (
          <PatternsTab analysis={analysis} g={g} range={range} now={now} catMap={catMap} />
        ) : (
          <GoalsTab analysis={analysis} g={g} from={from} to={to} isCurrent={isCurrent} future={future} now={now} />
        )}
      </div>
    </div>
  );
}

function GoalsTab({ analysis, g, from, to, isCurrent, future, now }: { analysis: ReturnType<typeof analyze>; g: Granularity; from: number; to: number; isCurrent: boolean; future: boolean; now: number }) {
  const cards = analysis.insights.filter((i) => i.area === 'goals' || i.area === 'opportunities');
  return (
    <div class="ins-grid">
      {cards.length > 0 && (
        <section class="wide-2 icards" aria-label={t('Goals and opportunities')}>
          {cards.map((i, k) => <InsightCard key={i.id} i={i} featured={k === 0} />)}
        </section>
      )}
      {cards.length === 0 && analysis.sufficiency.level !== 'ok' && <div class="wide-2"><NotEnough trackedDays={analysis.sufficiency.trackedDays} need={7} /></div>}
      {!future && <PlanReview from={from} to={to} week={g !== 'day'} isCurrent={isCurrent} now={now} />}
      {!future && <ProjectTime from={from} to={to} now={now} />}
      <div class="wide-2"><GoalsSection /></div>
      {g === 'week' && !future && <ReflectionCard key={weekId(from)} week={weekId(from)} />}
    </div>
  );
}

