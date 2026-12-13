import { locale, t } from '../i18n';
import { useEffect, useState } from 'preact/hooks';
import { MIN, fmtDuration, fmtTime, startOfDay } from '../core/time';

const STEP = 5 * MIN;
const HOUR = 60 * MIN;
type Zoom = 'day' | '6h' | '2h';
const SPAN: Record<Zoom, number> = { day: 24 * HOUR, '6h': 6 * HOUR, '2h': 2 * HOUR };

export interface RangeBlock {
  start: number;
  end: number;
  color: string;
}

const tickLabel = (tsk: number): string => new Date(tsk).toLocaleTimeString(locale(), { hour: 'numeric', ...(tsk % HOUR ? { minute: '2-digit' as const } : {}) });

function windowOf(zoom: Zoom, anchor: number, start: number, end: number): { ws: number; span: number } {
  if (zoom === 'day') {
    const ws = startOfDay(Math.min(anchor, start));
    const span = Math.min(48 * HOUR, Math.max(24 * HOUR, Math.ceil((end - ws) / HOUR) * HOUR));
    return { ws, span };
  }
  const span = SPAN[zoom];
  return { ws: Math.floor((anchor - span / 2) / (30 * MIN)) * 30 * MIN, span };
}

/**
 * Two handles on a timeline: drag, or use the arrow keys, to set when something started and ended.
 * It sits beside the exact date and time fields, which stay, and it shows what else is in the window
 * so a slot between two entries is easy to hit. A running entry only has a start handle.
 */
export function TimeRange({ start, end, now, blocks, usualMin, onChange }: {
  start: number; end: number | null; now: number; blocks: RangeBlock[]; usualMin?: number; onChange: (start: number, end: number | null) => void;
}) {
  const stop = end ?? now;
  const [zoom, setZoom] = useState<Zoom>(stop - start > 5 * HOUR ? 'day' : '6h');
  const [anchor, setAnchor] = useState((start + stop) / 2);
  const { ws, span } = windowOf(zoom, anchor, start, stop);
  const we = ws + span;

  // An entry that leaves the window (typed times, a chip) brings the window with it; one too long for it opens the whole day.
  useEffect(() => {
    if (start >= ws && stop <= we) return;
    if (stop - start > span) setZoom('day');
    else setAnchor((start + stop) / 2);
  }, [start, stop, ws, we, span]);

  const limit = Math.max(now, stop);
  const units = Math.round(span / STEP);
  const val = (ts: number): number => Math.max(0, Math.min(units, Math.round((ts - ws) / STEP)));
  const ts = (v: number): number => ws + v * STEP;
  const pct = (tsk: number): number => Math.max(0, Math.min(100, ((tsk - ws) / span) * 100));

  const moveStart = (v: number) => {
    const tsk = Math.min(ts(v), stop - STEP);
    onChange(Math.min(tsk, limit), end);
  };
  const moveEnd = (v: number) => onChange(start, Math.min(Math.max(ts(v), start + STEP), limit));
  const lasting = (min: number) => {
    const d = min * MIN;
    if (start + d <= limit) onChange(start, start + d);
    else onChange(limit - d, limit);
  };

  const tickEvery = span > 24 * HOUR ? 6 * HOUR : span > 6 * HOUR ? 3 * HOUR : span > 2 * HOUR ? HOUR : 30 * MIN;
  const ticks: number[] = [];
  for (let tsk = Math.ceil(ws / tickEvery) * tickEvery; tsk < we; tsk += tickEvery) ticks.push(tsk);
  const visible = blocks.filter((b) => b.end > ws && b.start < we);
  const durations = [...new Set([...(usualMin ? [usualMin] : []), 15, 30, 60, 120])].sort((a, b) => a - b);

  return (
    <div class="timerange" role="group" aria-label={t('Adjust the times with a slider')}>
      <div class="tr-top">
        <span class="tr-read mono" aria-live="polite">
          {fmtTime(start)} → {end === null ? t('now') : fmtTime(end)} · {fmtDuration(stop - start)}
        </span>
        <span class="seg tr-zoom" role="group" aria-label={t('Slider range')}>
          {(['day', '6h', '2h'] as Zoom[]).map((z) => (
            <button key={z} type="button" class={`seg-btn${zoom === z ? ' on' : ''}`} aria-pressed={zoom === z} onClick={() => { setZoom(z); setAnchor((start + stop) / 2); }}>
              {z === 'day' ? t('Day') : z === '6h' ? '6 h' : '2 h'}
            </button>
          ))}
        </span>
      </div>
      <div class="tr-track">
        <div class="tr-rail" aria-hidden="true">
          {visible.map((b, i) => (
            <span key={i} class="tr-block" style={{ left: `${pct(b.start)}%`, width: `${Math.max(0.6, pct(b.end) - pct(b.start))}%`, background: b.color }} />
          ))}
          {limit < we && <span class="tr-future" style={{ left: `${pct(limit)}%` }} />}
          <span class="tr-fill" style={{ left: `${pct(start)}%`, width: `${pct(stop) - pct(start)}%` }} />
          {end === null && <span class="tr-now" style={{ left: `${pct(stop)}%` }} />}
        </div>
        <input
          class="tr-input tr-from" type="range" min={0} max={units} step={1} value={val(start)}
          aria-label={t('Start time')} aria-valuetext={fmtTime(start)}
          onInput={(e) => moveStart(Number(e.currentTarget.value))}
        />
        {end !== null && (
          <input
            class="tr-input tr-to" type="range" min={0} max={units} step={1} value={val(end)}
            aria-label={t('End time')} aria-valuetext={fmtTime(end)}
            onInput={(e) => moveEnd(Number(e.currentTarget.value))}
          />
        )}
      </div>
      <div class="tr-ticks" aria-hidden="true">
        {ticks.map((tsk) => <span key={tsk} style={{ left: `${pct(tsk)}%` }}>{tickLabel(tsk)}</span>)}
      </div>
      {end !== null && (
        <div class="tr-chips" role="group" aria-label={t('Quick lengths')}>
          <span class="smart-label">{t('Lasted')}</span>
          {durations.map((m) => (
            <button key={m} type="button" class={`chip sm${usualMin === m ? ' usual' : ''}`} aria-pressed={Math.round((end - start) / MIN) === m} onClick={() => lasting(m)}>
              {fmtDuration(m * MIN)}{usualMin === m ? ' · usual' : ''}
            </button>
          ))}
          {now - start >= STEP && Math.abs(now - end) > STEP && <button type="button" class="chip sm" onClick={() => onChange(start, now)}>{t('Until now')}</button>}
        </div>
      )}
    </div>
  );
}
