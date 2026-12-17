import { T, t } from '../i18n';
import { useMemo } from 'preact/hooks';
import { DAY_PARTS, activityResolver, type DayPart } from '../core/activityintel';
import { restChecker } from '../core/activities';
import type { Granularity, Range } from '../core/compare';
import { dayPartShares, sequences, weekdayContrasts, WEEKEND_EVIDENCE } from '../core/patterns';
import type { RhythmStatus } from '../core/rhythms';
import type { Analysis } from '../core/smartinsights';
import { addDays, fmtDuration } from '../core/time';
import { weekStart } from '../core/insights';
import type { Category, ID } from '../core/types';
import { HourStrip, Spark, nameOf } from './InsightParts';
import { InsightCard, NotEnough } from './InsightCards';
import { catColor } from './helpers';
import { useData } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

/** The Patterns tab: routines found in the history, how the day and the week are shaped, and what follows what. */

interface Props {
  analysis: Analysis;
  g: Granularity;
  range: Range;
  now: number;
  catMap: Map<ID, Category>;
}

const PART: Record<DayPart, string> = { morning: T('Morning'), afternoon: T('Afternoon'), evening: T('Evening'), night: T('Night') };
const STATUS: Record<RhythmStatus, string> = { steady: T('Steady'), building: T('Building'), interrupted: T('Paused'), slipping: T('Slipping') };

function Routines({ analysis }: { analysis: Analysis }) {
  const list = analysis.rhythms.slice(0, 8);
  return (
    <section class="card panel" aria-label={t('Routines')}>
      <div class="card-head">
        <h3 class="eyebrow">{t('Routines')}</h3>
        <span class="ichip">{t('Detected from your history')}</span>
      </div>
      <p class="sub small">{t('These are activities that keep coming back. You did not set them up: Tempo found them. Goals you created yourself are under Goals.')}</p>
      {list.length === 0 ? (
        <p class="sub">{t('No activity has come back often enough yet to call it a routine. It takes a few weeks of regular tracking.')}</p>
      ) : (
        <ul class="act-list">
          {list.map((r) => (
            <li key={r.stat.key}>
              <button type="button" class="act-row" onClick={() => ui.set({ report: { ...ui.state.report, tab: 'time', activity: r.stat.key, focus: null } })}>
                <span class="nm">{r.stat.name}</span>
                <span class={`trend ${r.status === 'steady' ? 'steady' : r.status === 'building' ? 'rising' : r.status === 'slipping' ? 'falling' : 'faded'}`}>{t(STATUS[r.status])}</span>
                <Spark values={r.stat.weekly.slice(-8).map((w) => w.days)} max={7} label={t('Active days per week, last 8 weeks: {v}', { v: r.stat.weekly.slice(-8).map((w) => w.days).join(', ') })} />
                <span class="sub small">{t('{n} days a week', { n: Math.round(r.stat.daysPerWeek * 10) / 10 })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DayBalance({ analysis }: { analysis: Analysis }) {
  const cur = dayPartShares(analysis.cur.hours);
  const periods = analysis.baseline?.periods ?? [];
  const usual = useMemo(() => {
    const shares = periods.map((p) => dayPartShares(p.hours)).filter((x): x is NonNullable<typeof x> => x !== null);
    if (shares.length < 3) return null;
    return Object.fromEntries(DAY_PARTS.map((p) => [p, shares.reduce((n, x) => n + x[p], 0) / shares.length])) as Record<DayPart, number>;
  }, [periods]);
  if (!cur) return null;
  return (
    <section class="card panel" aria-label={t('Balance of the day')}>
      <h3 class="eyebrow">{t('Balance of the day')}</h3>
      <ul class="parts">
        {DAY_PARTS.map((p) => (
          <li key={p}>
            <span class="nm">{t(PART[p])}</span>
            <span class="pbar"><span style={{ width: `${Math.round(cur[p] * 100)}%` }} />{usual && <i style={{ left: `${Math.round(usual[p] * 100)}%` }} title={t('Usual: {pct}%', { pct: Math.round(usual[p] * 100) })} />}</span>
            <span class="mono v">{Math.round(cur[p] * 100)}%</span>
          </li>
        ))}
      </ul>
      <p class="sub small">{usual ? t('Share of your waking time in each part of the day. The tick marks your usual.') : t('Share of your waking time in each part of the day. A usual needs a few more tracked periods.')}</p>
    </section>
  );
}

function Weekly({ asOf, catMap }: { asOf: number; catMap: Map<ID, Category> }) {
  const s = useData();
  const version = s.getVersion();
  const rows = useMemo(() => weekdayContrasts(s.entries(), addDays(weekStart(asOf), -56), asOf, asOf, restChecker(s.categories())).slice(0, 5), [version, asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section class="card panel" aria-label={t('Weekdays and weekends')}>
      <h3 class="eyebrow">{t('Weekdays and weekends')}</h3>
      {rows.length === 0 ? (
        <p class="sub">{t('No clear difference yet. This needs about {wd} tracked weekdays and {we} tracked weekend days in the last eight weeks.', { wd: WEEKEND_EVIDENCE.weekdayDays, we: WEEKEND_EVIDENCE.weekendDays })}</p>
      ) : (
        <table class="wk-table">
          <thead><tr><th scope="col">{t('Category')}</th><th scope="col">{t('Weekday')}</th><th scope="col">{t('Weekend day')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.categoryId ?? 'none'}>
                <th scope="row"><span class="swatch" style={{ background: catColor(r.categoryId ? catMap.get(r.categoryId) : undefined) }} /> {nameOf(catMap, r.categoryId)}</th>
                <td class="mono">{r.weekdayAvg >= 5 * 60_000 ? fmtDuration(r.weekdayAvg) : '–'}</td>
                <td class="mono">{r.weekendAvg >= 5 * 60_000 ? fmtDuration(r.weekendAvg) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p class="sub small">{t('Averages per tracked day. Days with nothing tracked are left out, not counted as zero.')}</p>
    </section>
  );
}

function Chains({ asOf }: { asOf: number }) {
  const s = useData();
  const version = s.getVersion();
  const list = useMemo(() => {
    const cats = s.categories();
    return sequences(s.entries(), addDays(weekStart(asOf), -56), asOf, asOf, activityResolver(cats), restChecker(cats)).slice(0, 4);
  }, [version, asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  return (
    <section class="card panel" aria-label={t('What follows what')}>
      <h3 class="eyebrow">{t('What follows what')}</h3>
      <ul class="chains">
        {list.map((c) => (
          <li key={`${c.a.key}${c.b.key}`}>
            <button type="button" class="linkish" onClick={() => ui.set({ report: { ...ui.state.report, tab: 'time', activity: c.a.key, focus: null } })}>{c.a.name}</button>
            <Icon name="right" size={13} />
            <button type="button" class="linkish" onClick={() => ui.set({ report: { ...ui.state.report, tab: 'time', activity: c.b.key, focus: null } })}>{c.b.name}</button>
            <span class="sub small">{t('{n} of {all} times', { n: c.count, all: c.of })}</span>
          </li>
        ))}
      </ul>
      <p class="sub small">{t('Pairs where the second started within 30 minutes of the first ending, in the last eight weeks.')}</p>
    </section>
  );
}

export function PatternsTab({ analysis, now, catMap }: Props) {
  const asOf = Math.min(now, analysis.cur.to);
  const cards = analysis.insights.filter((i) => i.area === 'patterns' || i.area === 'habits');
  if (analysis.sufficiency.level !== 'ok') return <NotEnough trackedDays={analysis.sufficiency.trackedDays} need={7} />;
  return (
    <div class="ins-grid">
      {cards.length > 0 && (
        <section class="wide-2 icards" aria-label={t('Patterns and habits')}>
          {cards.map((i, k) => <InsightCard key={i.id} i={i} featured={k === 0} />)}
        </section>
      )}
      <Routines analysis={analysis} />
      <DayBalance analysis={analysis} />
      <Weekly asOf={asOf} catMap={catMap} />
      <Chains asOf={asOf} />
      <section class="card panel wide-2" aria-label={t('Rhythm')}>
        <h3 class="eyebrow">{t('Hours of the day')}</h3>
        <HourStrip hours={analysis.cur.hours} />
      </section>
    </div>
  );
}

