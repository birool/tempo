import { locale, t } from '../i18n';
import { rotateHours, bestWindow, type PeriodStats } from '../core/insights';
import { HOUR, MIN, activeMs, addDays, dayChange, fmtDuration, fmtTime, startOfDay } from '../core/time';
import type { Category, Entry, ID } from '../core/types';
import { catColor } from './helpers';
import { ui } from './ui-state';

/** Pieces of the Insights screen that more than one tab shows. */

export const rangeText = (from: number, to: number): string => {
  const a = new Date(from);
  const b = new Date(addDays(to, -1));
  const sameMonth = a.getMonth() === b.getMonth();
  return `${a.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} – ${b.toLocaleDateString(locale(), sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
};

export const monthText = (from: number): string => new Date(from).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });

export const delta = (cur: number, prev: number | undefined): { text: string; up: boolean } | null => {
  if (prev === undefined) return null;
  const d = cur - prev;
  if (Math.abs(d) < 5 * MIN) return null;
  return { text: `${d > 0 ? '+' : '−'}${fmtDuration(Math.abs(d))}`, up: d > 0 };
};

export const nameOf = (m: Map<ID, Category>, id: ID | null): string => (id ? m.get(id)?.name ?? t('Uncategorised') : t('No category'));

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div class="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function CategoryBars({ cur, prev, catMap, against = t('Compared with last week'), limit = 8, onPick }: { cur: PeriodStats; prev: PeriodStats | null; catMap: Map<ID, Category>; against?: string; limit?: number; onPick?: (id: ID | null) => void }) {
  const max = Math.max(1, ...cur.byCategory.map((c) => c.ms));
  const before = new Map((prev?.byCategory ?? []).map((c) => [c.categoryId, c.ms]));
  return (
    <ul class="catbars">
      {cur.byCategory.slice(0, limit).map((c) => {
        const d = prev && prev.total >= HOUR ? delta(c.ms, before.get(c.categoryId) ?? 0) : null;
        const cat = c.categoryId ? catMap.get(c.categoryId) : undefined;
        return (
          <li key={c.categoryId ?? 'none'}>
            <div class="cb-top">
              <span class="swatch" style={{ background: catColor(cat) }} />
              {onPick ? <button type="button" class="nm linkish" onClick={() => onPick(c.categoryId)}>{nameOf(catMap, c.categoryId)}</button> : <span class="nm">{nameOf(catMap, c.categoryId)}</span>}
              {d && <span class={`cb-delta ${d.up ? 'up' : 'down'}`} title={against}>{d.text}</span>}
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

export function DayBars({ cur, catMap, now }: { cur: PeriodStats; catMap: Map<ID, Category>; now: number }) {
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

export function HourStrip({ hours }: { hours: number[] }) {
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

/** The weeks of a month as a calendar: each day tinted by how much was tracked, tapping one opens that day. */
export function MonthGrid({ cur, now }: { cur: PeriodStats; now: number }) {
  const max = Math.max(HOUR, ...cur.days.map((d) => d.ms));
  const first = new Date(cur.days[0].day).getDay();
  const lead = (first + 6) % 7;
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'narrow' }));
  return (
    <div class="monthgrid" role="group" aria-label={t('Time per day')}>
      {names.map((n, i) => <span key={`h${i}`} class="mg-head" aria-hidden="true">{n}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} class="mg-blank" />)}
      {cur.days.map((d) => {
        const future = d.day > now;
        const label = new Date(d.day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
        return (
          <button key={d.day} type="button" class={`mg-day${d.day === startOfDay(now) ? ' today' : ''}`} disabled={future} aria-label={t('{label}, {v}. Open this day.', { label, v: d.ms ? t('{time} awake', { time: fmtDuration(d.ms) }) : d.rest ? t('only rest tracked') : t('nothing tracked') })} onClick={() => ui.set({ report: { ...ui.state.report, mode: 'day', anchor: d.day + 12 * HOUR } })}>
            <i style={{ opacity: d.ms ? 0.18 + 0.82 * (d.ms / max) : 0 }} />
            <span>{new Date(d.day).getDate()}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A few bars for the weeks of an activity, oldest first. The label tells a screen reader what the shape says. */
export function Spark({ values, label, max }: { values: number[]; label: string; max?: number }) {
  const top = Math.max(max ?? 0, ...values, 1);
  return (
    <span class="spark" role="img" aria-label={label}>
      {values.map((v, i) => <i key={i} class={i === values.length - 1 ? 'last' : ''} style={{ height: `${v ? Math.max(12, (v / top) * 100) : 4}%` }} />)}
    </span>
  );
}

/** The longest sessions of the period, rest left out. Each opens the entry. */
export function SessionList({ entries, catMap, now, title }: { entries: Entry[]; catMap: Map<ID, Category>; now: number; title?: string }) {
  if (!entries.length) return null;
  return (
    <ul class="works sessions" aria-label={title}>
      {entries.map((e) => (
        <li key={e.id}>
          <span class="swatch" style={{ background: catColor(e.categoryId ? catMap.get(e.categoryId) : undefined) }} />
          <button type="button" class="nm linkish" onClick={() => ui.openEntry(e)}>{e.title || nameOf(catMap, e.categoryId)}</button>
          <span class="sub small">{new Date(e.start).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' })} · {fmtTime(e.start)}</span>
          <span class="v">{fmtDuration(activeMs(e, now))}</span>
        </li>
      ))}
    </ul>
  );
}

