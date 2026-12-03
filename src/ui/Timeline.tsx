import { useEffect, useRef, useState } from 'preact/hooks';
import { store } from '../app';
import { layoutLanes } from '../core/layout';
import { activeMs, addDays, atHour, endOf, entriesInRange, findGaps, fmtDuration, fmtTime, HOUR, MIN, isPaused, startOfDay } from '../core/time';
import type { Entry } from '../core/types';
import { entryDetails } from '../core/fields';
import { catColor, categoryOf, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';

const PX = 60; // pixels per hour
const pad2 = (n: number) => String(n).padStart(2, '0');

/** One day as a vertical timeline: tracked blocks, breaks, overlaps, and untracked gaps you can fill. */
export function Timeline() {
  const s = useData();
  const { day } = useUi();
  const now = useNow(20_000);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: 'move' | 'start' | 'end'; y: number; start: number; end: number; pointer: number } | null>(null);
  const ignoreClick = useRef(false);
  const previewRef = useRef<{ id: string; start: number; end: number } | null>(null);
  const [preview, setPreview] = useState<{ id: string; start: number; end: number } | null>(null);

  const beginAdjust = (ev: PointerEvent, e: Entry) => {
    if (e.end === null || ev.button !== 0) return;
    const target = ev.target as HTMLElement;
    const handle = target.closest<HTMLElement>('[data-edge]');
    const mode = (handle?.dataset.edge as 'start' | 'end' | undefined) ?? 'move';
    ev.preventDefault();
    ev.stopPropagation();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    drag.current = { id: e.id, mode, y: ev.clientY, start: e.start, end: e.end, pointer: ev.pointerId };
    ignoreClick.current = false;
  };

  const moveAdjust = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== ev.pointerId) return;
    const delta = Math.round(((ev.clientY - d.y) / PX) * 60 / 5) * 5 * MIN;
    let start = d.start;
    let end = d.end;
    if (d.mode === 'move') {
      start = d.start + delta;
      end = d.end + delta;
    } else if (d.mode === 'start') {
      start = Math.min(d.end - 5 * MIN, Math.max(day, d.start + delta));
    } else {
      end = Math.max(d.start + 5 * MIN, Math.min(dayEnd, d.end + delta));
    }
    const next = { id: d.id, start, end };
    previewRef.current = next;
    setPreview(next);
  };

  const finishAdjust = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== ev.pointerId) return;
    const next = previewRef.current?.id === d.id ? previewRef.current : null;
    drag.current = null;
    previewRef.current = null;
    setPreview(null);
    if (next && (next.start !== d.start || next.end !== d.end)) {
      store.updateEntry(d.id, { start: next.start, end: next.end }, Date.now());
      ui.toast('Time updated');
      ignoreClick.current = true;
    }
  };
  const prefs = s.snap.prefs;
  const isToday = day === startOfDay(now);
  const dayEnd = addDays(day, 1);

  const list = entriesInRange(s.entries(), day, dayEnd, now);
  const clipS = (e: Entry) => Math.max(e.start, day);
  const clipE = (e: Entry) => Math.min(endOf(e, now), dayEnd);
  const first = list.length ? Math.min(...list.map(clipS)) : null;
  const last = list.length ? Math.max(...list.map(clipE)) : null;

  const hourOf = (t: number) => Math.floor((t - day) / HOUR);
  let fromH = prefs.dayStartHour;
  if (first !== null) fromH = Math.min(fromH, hourOf(first));
  let toH = isToday ? Math.ceil((now - day) / HOUR) + 1 : (last !== null ? Math.ceil((last - day) / HOUR) + 1 : fromH + 8);
  if (last !== null) toH = Math.max(toH, Math.ceil((last - day) / HOUR));
  toH = Math.min(24, Math.max(toH, fromH + 6));
  fromH = Math.max(0, Math.min(fromH, toH - 6));
  const from = atHour(day, fromH);
  const to = toH >= 24 ? dayEnd : atHour(day, toH);
  const height = ((to - from) / HOUR) * PX;
  const y = (t: number) => ((t - from) / HOUR) * PX;

  const placed = layoutLanes(list, (e) => ({ start: clipS(e), end: Math.max(clipE(e), clipS(e) + 5 * 60_000) }));
  const gaps = findGaps(list, day, isToday ? now : last ?? day, now, prefs.minGapMinutes * 60_000);
  const hours = Array.from({ length: toH - fromH + 1 }, (_, i) => fromH + i).filter((h) => h < 24 || toH === 24);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = isToday ? y(now) - el.clientHeight * 0.6 : first !== null ? y(first) - 24 : 0;
    el.scrollTop = Math.max(0, target);
    // only when the day changes or on first paint
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  if (!list.length && s.sync === 'connecting') {
    return <div class="timeline-empty"><div class="skel" /><div class="skel" /></div>;
  }

  return (
    <div class="timeline" ref={scroller} role="group" aria-label="Day timeline">
      <div class="tl-canvas" style={{ height: `${height}px` }}>
        {hours.map((h) => (
          <div class="tl-hour" key={h} style={{ top: `${y(h >= 24 ? dayEnd : atHour(day, h))}px` }}>
            <span>{pad2(h % 24)}:00</span>
          </div>
        ))}

        {!list.length && (
          <div class="tl-empty">
            <p>{isToday ? 'Nothing tracked yet today.' : 'Nothing tracked on this day.'}</p>
            <button type="button" class="btn sm" onClick={() => ui.openNew({ start: Math.min(now - 30 * 60_000, atHour(day, 12)), end: Math.min(now, atHour(day, 12) + 30 * 60_000) })}>
              <Icon name="plus" size={14} /> Add what you did
            </button>
          </div>
        )}

        {gaps.map((g) => (
          <button
            type="button" class="tl-gap" key={`gap-${g.start}`}
            style={{ top: `${y(g.start) + 1}px`, height: `${Math.max(22, y(g.end) - y(g.start) - 2)}px` }}
            aria-label={`Untracked ${fmtDuration(g.end - g.start)} from ${fmtTime(g.start)} to ${fmtTime(g.end)}. Fill it.`}
            onClick={() => ui.openNew({ start: g.start, end: g.end, gap: true })}
          >
            <span class="gap-main"><Icon name="plus" size={13} /> Untracked {fmtDuration(g.end - g.start)}</span>
            {y(g.end) - y(g.start) > 40 && <span class="gap-sub">{fmtTime(g.start)}–{fmtTime(g.end)}</span>}
          </button>
        ))}

        {placed.map(({ item: e, lane, lanes }) => {
          const adjusted = preview?.id === e.id ? preview : null;
          const cs = adjusted ? Math.max(adjusted.start, day) : clipS(e);
          const ce = adjusted ? Math.min(adjusted.end, dayEnd) : clipE(e);
          const h = Math.max(22, y(ce) - y(cs) - 2);
          const cat = categoryOf(e);
          const running = e.end === null;
          const details = h > 58 ? entryDetails(e, cat, 2) : [];
          const span = Math.max(1, ce - cs);
          return (
            <button
              type="button" key={e.id}
              class={`tl-block${running ? ' running' : ''}${lanes > 1 ? ' overlap' : ''}${running && isPaused(e) ? ' paused' : ''}`}
              style={{
                top: `${y(cs) + 1}px`, height: `${h}px`, '--c': catColor(cat),
                left: `calc(var(--gutter) + (100% - var(--gutter)) * ${lane / lanes})`,
                width: `calc((100% - var(--gutter)) / ${lanes} - 4px)`,
              }}
              aria-label={`${entryName(e)}, ${fmtTime(e.start)} to ${e.end ? fmtTime(e.end) : 'now'}, ${fmtDuration(activeMs(e, now))}${lanes > 1 ? ', overlaps another entry' : ''}. Drag to move; drag the top or bottom edge to adjust time.`}
              onPointerDown={(ev) => beginAdjust(ev, e)}
              onPointerMove={moveAdjust}
              onPointerUp={finishAdjust}
              onPointerCancel={finishAdjust}
              onClick={() => {
                if (ignoreClick.current) { ignoreClick.current = false; return; }
                ui.openEntry(e);
              }}
            >
              <span class="tl-resize top" data-edge="start" aria-hidden="true" />
              <span class="tl-resize bottom" data-edge="end" aria-hidden="true" />
              {e.pauses.map((p, i) => {
                const ps = Math.max(p.start, cs);
                const pe = Math.min(p.end ?? now, ce);
                if (pe <= ps) return null;
                return <span class="tl-break" key={i} style={{ top: `${((ps - cs) / span) * 100}%`, height: `${((pe - ps) / span) * 100}%` }} title="Break" />;
              })}
              <span class="tl-title">{entryName(e)}</span>
              {h > 40 && (
                <span class="tl-meta">
                  {fmtTime(e.start)}–{e.end ? fmtTime(e.end) : 'now'} · {fmtDuration(activeMs(e, now))}
                </span>
              )}
              {details.length > 0 && <span class="tl-meta">{details.join(' · ')}</span>}
            </button>
          );
        })}

        {isToday && now >= from && now <= to && (
          <div class="tl-now" style={{ top: `${y(now)}px` }} aria-hidden="true">
            <span>{fmtTime(now)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function addEntryDefaults(now: number): { start: number; end: number } {
  const list = store.entries().filter((e) => e.end !== null && e.end <= now && now - e.end < 12 * HOUR);
  const lastEnd = list.length ? Math.max(...list.map((e) => e.end as number)) : now - 30 * 60_000;
  return { start: Math.min(lastEnd, now - 5 * 60_000), end: now };
}
