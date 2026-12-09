import { useEffect, useRef, useState } from 'preact/hooks';
import { applyTimelineEdit } from '../actions';
import { store } from '../app';
import { layoutLanes } from '../core/layout';
import { SNAP, moveEntry, resizeEnd, resizeStart, type EditResult } from '../core/timeline-edit';
import { activeMs, addDays, atHour, clockHourAfterChange, dayChange, endOf, entriesInRange, findGaps, fmtDuration, fmtTime, HOUR, hoursAfter, isPaused, MIN, startOfDay } from '../core/time';
import type { Entry } from '../core/types';
import { dayKey, fmtClock, fmtEstimate, spentByTask, taskWindow } from '../core/tasks';
import { entryDetails, fieldsForEntry } from '../core/fields';
import { catColor, categoryOf, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { ui } from './ui-state';
import { gapKey } from '../core/gaps';
import { provenance, PROVENANCE_TEXT } from '../core/provenance';
import { isGapSetAside, useQuiet } from './quiet';
import { KindEditor } from './KindEditor';

const PX = 60; // pixels per hour
type DragMode = 'move' | 'start' | 'end';
interface Press { base: Entry; mode: DragMode; y0: number; active: boolean; touch: boolean; el: HTMLElement; pid: number; timer: number }
const pad2 = (n: number) => String(n).padStart(2, '0');

/** One day as a vertical timeline: tracked blocks, breaks, overlaps, and untracked gaps you can fill. */
export function Timeline() {
  const s = useData();
  const { day } = useUi();
  const now = useNow(20_000);
  const scroller = useRef<HTMLDivElement>(null);
  useQuiet();
  const prefs = s.snap.prefs;
  const isToday = day === startOfDay(now);
  const dayEnd = addDays(day, 1);

  const [drag, setDrag] = useState<{ id: string; mode: DragMode; base: Entry; result: EditResult } | null>(null);
  const press = useRef<Press | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const quiet = useRef(false);
  const [kindId, setKindId] = useState<string | null>(null);
  // Contexts and secondary activities are drawn beside the blocks. They are never counted, so they have no lanes of their own.
  const ctxs = s.contexts().filter((c) => c.start < dayEnd && (c.end ?? now) > day);
  const sides = s.secondaries().filter((c) => c.start < dayEnd && (c.end ?? now) > day);
  const all = s.entries();
  const list = entriesInRange(all, day, dayEnd, now);
  const preview = new Map((drag?.result.changed ?? []).map((c) => [c.id, c]));
  const view = drag ? list.map((e) => preview.get(e.id) ?? e) : list;
  const clipS = (e: Entry) => Math.max(e.start, day);
  const clipE = (e: Entry) => Math.min(endOf(e, now), dayEnd);
  const first = list.length ? Math.min(...list.map(clipS)) : null;
  const last = list.length ? Math.max(...list.map(clipE)) : null;

  // What was planned for a set time that day: shown behind what actually happened.
  const planned = s.tasks().flatMap((t) => {
    const w = t.day === dayKey(day) ? taskWindow(t) : null;
    return w ? [{ task: t, start: Math.max(w.start, day), end: Math.min(w.end, dayEnd) }] : [];
  });
  const pFirst = planned.length ? Math.min(...planned.map((p) => p.start)) : null;
  const pLast = planned.length ? Math.max(...planned.map((p) => p.end)) : null;

  const hourOf = (t: number) => Math.floor((t - day) / HOUR);
  // Hours here count from the start of the day, so a day that starts at 05:00 shows 05:00 as its hour 0.
  const shiftH = Math.floor(dayChange() / 60);
  let fromH = Math.max(0, prefs.dayStartHour - shiftH);
  if (first !== null) fromH = Math.min(fromH, hourOf(first));
  if (pFirst !== null) fromH = Math.min(fromH, hourOf(pFirst));
  let toH = isToday ? Math.ceil((now - day) / HOUR) + 1 : (last !== null ? Math.ceil((last - day) / HOUR) + 1 : fromH + 8);
  if (last !== null) toH = Math.max(toH, Math.ceil((last - day) / HOUR));
  if (pLast !== null) toH = Math.max(toH, Math.ceil((pLast - day) / HOUR));
  toH = Math.min(24, Math.max(toH, fromH + 6));
  fromH = Math.max(0, Math.min(fromH, toH - 6));
  const from = hoursAfter(day, fromH);
  const to = toH >= 24 ? dayEnd : hoursAfter(day, toH);
  const height = ((to - from) / HOUR) * PX;
  const y = (t: number) => ((t - from) / HOUR) * PX;

  const spentOn = spentByTask(list, now);
  const placed = layoutLanes(view, (e) => ({ start: clipS(e), end: Math.max(clipE(e), clipS(e) + 5 * 60_000) }));
  const gaps = findGaps(view, day, isToday ? now : last ?? day, now, prefs.minGapMinutes * 60_000);
  const hours = Array.from({ length: toH - fromH + 1 }, (_, i) => fromH + i).filter((h) => h < 24 || toH === 24);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = isToday ? y(now) - el.clientHeight * 0.6 : first !== null ? y(first) - 24 : 0;
    el.scrollTop = Math.max(0, target);
    // only when the day changes or on first paint
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  // Once a long press has picked a block up on a touch screen, the finger must drag it, not scroll the page.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const stop = (ev: TouchEvent) => {
      if (press.current?.active) ev.preventDefault();
    };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  });

  const window_ = { from: day, to: dayEnd };
  const compute = (st: Press, dy: number, fine: boolean): EditResult => {
    const d = (dy / PX) * HOUR;
    const opts = { step: fine ? MIN : SNAP, window: window_ };
    if (st.mode === 'move') return moveEntry(all, st.base, st.base.start + d, now, opts);
    if (st.mode === 'start') return resizeStart(all, st.base, st.base.start + d, now, opts);
    return resizeEnd(all, st.base, (st.base.end ?? now) + d, now, opts);
  };
  const activate = (st: Press) => {
    if (st.active) return;
    st.active = true;
    try { st.el.setPointerCapture(st.pid); } catch { /* the pointer may already be gone */ }
    if (st.touch) navigator.vibrate?.(12);
    setDrag({ id: st.base.id, mode: st.mode, base: st.base, result: { changed: [], stoppedBy: null, blocked: false } });
  };
  const onDown = (ev: PointerEvent, base: Entry, mode: DragMode) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (mode !== 'move') ev.stopPropagation();
    const st: Press = { base, mode, y0: ev.clientY, active: false, touch: ev.pointerType !== 'mouse', el: ev.currentTarget as HTMLElement, pid: ev.pointerId, timer: 0 };
    press.current = st;
    if (mode !== 'move') activate(st);
    else if (st.touch) st.timer = window.setTimeout(() => activate(st), 320);
  };
  const onMove = (ev: PointerEvent) => {
    const st = press.current;
    if (!st) return;
    const dy = ev.clientY - st.y0;
    if (!st.active) {
      if (st.touch && Math.abs(dy) > 8) { window.clearTimeout(st.timer); press.current = null; } // they are scrolling
      else if (!st.touch && Math.abs(dy) > 4) activate(st);
      else return;
      if (!press.current) return;
    }
    setDrag({ id: st.base.id, mode: st.mode, base: st.base, result: compute(st, dy, ev.altKey) });
  };
  const onUp = (ev: PointerEvent) => {
    const st = press.current;
    if (!st) return;
    window.clearTimeout(st.timer);
    press.current = null;
    if (!st.active) return;
    const r = compute(st, ev.clientY - st.y0, ev.altKey);
    setDrag(null);
    quiet.current = true;
    window.setTimeout(() => { quiet.current = false; }, 60);
    applyTimelineEdit(r, st.mode === 'move' ? 'Moved' : 'Resized');
  };
  const onCancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
    setDrag(null);
  };
  const onKey = (ev: KeyboardEvent, e: Entry) => {
    if ((ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    const d = (ev.key === 'ArrowUp' ? -1 : 1) * (ev.altKey ? MIN : SNAP);
    const opts = { step: ev.altKey ? MIN : SNAP, window: window_ };
    const r = ev.shiftKey ? resizeEnd(all, e, (e.end ?? now) + d, now, opts) : moveEntry(all, e, e.start + d, now, opts);
    if (r.changed.length) applyTimelineEdit(r, ev.shiftKey ? 'Resized' : 'Moved');
    else if (r.stoppedBy) ui.toast(`Stopped at ${entryName(r.stoppedBy)}`);
  };

  if (!list.length && s.sync === 'connecting') {
    return <div class="timeline-empty"><div class="skel" /><div class="skel" /></div>;
  }

  return (
    <div class="timeline" ref={scroller} role="group" aria-label="Day timeline">
      {kindId && <KindEditor id={kindId} onClose={() => setKindId(null)} />}
      <div class={`tl-canvas${ctxs.length ? ' has-ctx' : ''}${sides.length ? ' has-side' : ''}`} ref={canvas} style={{ height: `${height}px` }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
        {hours.map((h) => (
          <div class="tl-hour" key={h} style={{ top: `${y(h >= 24 ? dayEnd : hoursAfter(day, h))}px` }}>
            <span>{pad2(clockHourAfterChange(h))}:00</span>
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
            type="button" class={`tl-gap${isGapSetAside(gapKey(g)) ? ' quiet' : ''}`} key={`gap-${g.start}`}
            style={{ top: `${y(g.start) + 1}px`, height: `${Math.max(22, y(g.end) - y(g.start) - 2)}px` }}
            aria-label={`Untracked ${fmtDuration(g.end - g.start)} from ${fmtTime(g.start)} to ${fmtTime(g.end)}. Fill it.`}
            onClick={() => ui.openNew({ start: g.start, end: g.end, gap: true })}
          >
            <span class="gap-main"><Icon name="plus" size={13} /> Untracked {fmtDuration(g.end - g.start)}</span>
            {y(g.end) - y(g.start) > 40 && <span class="gap-sub">{fmtTime(g.start)}–{fmtTime(g.end)}</span>}
          </button>
        ))}

        {planned.map(({ task, start, end }) => {
          const cat = store.category(task.categoryId);
          return (
            <button
              type="button" key={`plan-${task.id}`} class={`tl-plan${task.done ? ' done' : ''}`}
              style={{ top: `${y(start) + 1}px`, height: `${Math.max(22, y(end) - y(start) - 2)}px`, '--c': catColor(cat) }}
              aria-label={`Planned: ${task.title} at ${fmtClock(task.at as string)}${task.done ? ', done' : ''}`}
              onClick={() => ui.openTask(task.id)}
            >
              <span class="tl-title">{task.title}</span>
              {y(end) - y(start) > 40 && (
                <span class="tl-meta">
                  Planned {fmtClock(task.at as string)}{task.estimate ? ` · ${fmtEstimate(task.estimate)}` : ''}
                  {(spentOn.get(task.id) ?? 0) >= MIN ? ` · ${fmtDuration(spentOn.get(task.id) ?? 0)} tracked` : ''}
                </span>
              )}
            </button>
          );
        })}

        {placed.map(({ item: e, lane, lanes }) => {
          const cs = clipS(e);
          const ce = clipE(e);
          const h = Math.max(22, y(ce) - y(cs) - 2);
          const cat = categoryOf(e);
          const running = e.end === null;
          const details = h > 58 ? entryDetails(e, { fields: fieldsForEntry(e, cat, e.taskId ? s.snap.tasks?.[e.taskId] : undefined) }, 2) : [];
          const span = Math.max(1, ce - cs);
          const dragging = drag?.id === e.id;
          const joint = !!drag && !dragging && preview.has(e.id);
          const startsToday = e.start >= day;
          const endsToday = e.end !== null && e.end <= dayEnd;
          return (
            <button
              type="button" key={e.id}
              class={`tl-block${provenance(e) === 'estimated' ? ' est' : ''}${running ? ' running' : ''}${dragging ? ' dragging' : ''}${joint ? ' joint' : ''}${lanes > 1 ? ' overlap' : ''}${running && isPaused(e) ? ' paused' : ''}`}
              style={{
                top: `${y(cs) + 1}px`, height: `${h}px`, '--c': catColor(cat),
                left: `calc(var(--gutter) + (100% - var(--gutter) - var(--rail, 0px)) * ${lane / lanes})`,
                width: `calc((100% - var(--gutter) - var(--rail, 0px)) / ${lanes} - 4px)`,
              }}
              aria-label={`${entryName(e)}, ${provenance(e) === 'estimated' ? 'approximately ' : ''}${fmtTime(e.start)} to ${e.end ? fmtTime(e.end) : 'now'}, ${fmtDuration(activeMs(e, now))}, ${PROVENANCE_TEXT[provenance(e)]}${lanes > 1 ? ', overlaps another entry' : ''}`}
              aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
              onClick={() => { if (!quiet.current) ui.openEntry(e); }}
              onPointerDown={startsToday && (endsToday || running) ? (ev) => onDown(ev, e, 'move') : undefined}
              onKeyDown={(ev) => onKey(ev, e)}
              onContextMenu={(ev) => { if (press.current?.active) ev.preventDefault(); }}
            >
              {startsToday && h >= 30 && <span class="tl-h top" aria-hidden="true" onPointerDown={(ev) => onDown(ev, e, 'start')} />}
              {endsToday && !running && h >= 30 && <span class="tl-h bottom" aria-hidden="true" onPointerDown={(ev) => onDown(ev, e, 'end')} />}
              {e.pauses.map((p, i) => {
                const ps = Math.max(p.start, cs);
                const pe = Math.min(p.end ?? now, ce);
                if (pe <= ps) return null;
                return <span class="tl-break" key={i} style={{ top: `${((ps - cs) / span) * 100}%`, height: `${((pe - ps) / span) * 100}%` }} title="Break" />;
              })}
              <span class="tl-title">{entryName(e)}</span>
              {h > 40 && (
                <span class="tl-meta">
                  {provenance(e) === 'estimated' ? '≈ ' : ''}{fmtTime(e.start)}–{e.end ? fmtTime(e.end) : 'now'} · {fmtDuration(activeMs(e, now))}{provenance(e) === 'corrected' ? ' · edited' : ''}
                </span>
              )}
              {details.length > 0 && <span class="tl-meta">{details.join(' · ')}</span>}
            </button>
          );
        })}

        {ctxs.map((c) => {
          const cs = Math.max(c.start, day);
          const ce = Math.min(c.end ?? now, dayEnd);
          const h = Math.max(18, y(ce) - y(cs) - 2);
          return (
            <button
              type="button" key={c.id} class={`tl-ctx${c.end === null ? ' running' : ''}`} style={{ top: `${y(cs) + 1}px`, height: `${h}px` }}
              aria-label={`Context: ${c.title}, ${fmtTime(c.start)} to ${c.end ? fmtTime(c.end) : 'now'}. Not counted as time. Edit.`}
              title={`${c.title} · ${fmtTime(c.start)}–${c.end ? fmtTime(c.end) : 'now'} · not counted as time`}
              onClick={() => setKindId(c.id)}
            >
              <span class="tl-ctx-name">{c.title}</span>
            </button>
          );
        })}

        {sides.map((c) => {
          const cs = Math.max(c.start, day);
          const ce = Math.min(c.end ?? now, dayEnd);
          const h = Math.max(18, y(ce) - y(cs) - 2);
          return (
            <button
              type="button" key={c.id} class={`tl-side${c.end === null ? ' running' : ''}`} style={{ top: `${y(cs) + 1}px`, height: `${h}px` }}
              aria-label={`Alongside: ${c.title}, ${fmtTime(c.start)} to ${c.end ? fmtTime(c.end) : 'now'}. Adds no time. Edit.`}
              title={`Also: ${c.title} · ${fmtTime(c.start)}–${c.end ? fmtTime(c.end) : 'now'} · adds no time`}
              onClick={() => setKindId(c.id)}
            >
              <span class="tl-side-name">{c.title}</span>
            </button>
          );
        })}

        {drag && (() => {
          const m = drag.result.changed[0] ?? drag.base;
          const top = Math.max(0, y(Math.max(m.start, day)) - 26);
          const stopped = drag.result.stoppedBy;
          const other = drag.result.changed[1];
          return (
            <div class="tl-tip" role="status" style={{ top: `${top}px` }}>
              <strong>{fmtTime(m.start)}–{m.end ? fmtTime(m.end) : 'now'}</strong> · {fmtDuration(activeMs(m, now))}
              {other && <span> · {entryName(other)} adjusts</span>}
              {stopped && !other && <span> · stops at {entryName(stopped)}</span>}
            </div>
          );
        })()}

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
