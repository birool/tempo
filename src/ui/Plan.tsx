import { useEffect } from 'preact/hooks';
import { planTomorrow, setPlanHours, shiftPlanDay } from '../actions';
import {
  addDaysKey, dayKey, dayLoad, fmtEstimate, fmtPlanDay, fromDayKey, inboxTasks, isDayKey, tasksOn, todayKey, tomorrowKey, weekAhead,
} from '../core/tasks';
import { dayLabel, fmtDayLong } from '../core/time';
import { plural } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { QuickAdd, Rollover, TaskList } from './Tasks';
import { ui } from './ui-state';

/* ---------- how full the day is ---------- */

function LoadMeter({ day }: { day: string }) {
  const s = useData();
  const hours = s.snap.prefs.planHours;
  const load = dayLoad(s.tasks(), day, hours * 60);
  const done = Math.min(100, (load.doneMin / load.capacity) * 100);
  const open = Math.min(100 - done, (load.openMin / load.capacity) * 100);
  const state = load.over ? 'over' : load.fraction >= 0.85 ? 'full' : '';

  let line: string;
  if (!load.count) line = `Room for about ${fmtEstimate(load.capacity)} of focused work.`;
  else if (load.over) line = `${fmtEstimate(load.planned - load.capacity)} more than fits. Move something to another day, or trim an estimate.`;
  else if (load.free === 0) line = 'The day is exactly full.';
  else line = `${fmtEstimate(load.free)} still free.`;
  if (load.unestimated > 0) line += ` ${plural(load.unestimated, 'task')} without an estimate, so the real total is a little higher.`;

  return (
    <div class={`load ${state}`}>
      <div class="load-top">
        <span class="load-num"><strong>{load.planned ? fmtEstimate(load.planned) : '0m'}</strong> planned</span>
        <span class="load-cap">
          of
          <button type="button" class="mini" aria-label="Fewer hours in a day" onClick={() => setPlanHours(hours - 0.5)} disabled={hours <= 1}><Icon name="left" size={13} /></button>
          <span class="mono" title="Focused hours you can realistically fit in a day">{hours}h</span>
          <button type="button" class="mini" aria-label="More hours in a day" onClick={() => setPlanHours(hours + 0.5)} disabled={hours >= 16}><Icon name="right" size={13} /></button>
        </span>
      </div>
      <div class="meter load-meter" role="img" aria-label={`${fmtEstimate(load.planned)} planned of ${hours} hours`}>
        <span class="lm-done" style={{ width: `${done}%` }} />
        <span class="lm-open" style={{ width: `${open}%` }} />
      </div>
      <p class="hint">{line}</p>
    </div>
  );
}

/* ---------- the next seven days ---------- */

function WeekAhead({ selected, strip }: { selected: string; strip?: boolean }) {
  const s = useData();
  const now = useNow(60_000);
  const today = todayKey(now);
  const days = weekAhead(s.tasks(), today, strip ? 14 : 7, s.snap.prefs.planHours * 60);
  const grid = (
      <div class={strip ? 'ahead-strip' : 'ahead'} role={strip ? 'group' : undefined} aria-label={strip ? 'Pick a day to plan' : undefined}>
        {days.map((d) => {
          const date = new Date(fromDayKey(d.key));
          const label = d.key === today ? 'Today' : date.toLocaleDateString([], { weekday: 'short' });
          const fill = Math.min(100, Math.round(d.load.fraction * 100));
          return (
            <button
              type="button" key={d.key} class={`acol${d.key === selected ? ' selected' : ''}${d.load.over ? ' over' : ''}`}
              aria-pressed={d.key === selected}
              aria-label={`${fmtPlanDay(d.key, now)}, ${d.open ? plural(d.open, 'task') + ' to do' : 'nothing planned'}${d.load.over ? ', more than fits' : ''}. Plan this day.`}
              onClick={() => ui.set({ planDay: d.key })}
            >
              <span class="aday">{label}</span>
              <span class="adate">{date.getDate()}</span>
              <span class="atrack"><span class="abar" style={{ height: `${d.count ? Math.max(8, fill) : 0}%` }} /></span>
              <span class="acount">{d.open || '–'}</span>
            </button>
          );
        })}
      </div>
  );
  if (strip) return grid;
  return (
    <section class="card panel" aria-label="The week ahead">
      <h3 class="eyebrow">Week ahead</h3>
      {grid}
      <p class="sub small">Open tasks per day. The bar shows how full the day is.</p>
    </section>
  );
}

/* ---------- the inbox ---------- */

function Inbox({ planDay }: { planDay: string }) {
  const s = useData();
  const now = useNow(60_000);
  const list = inboxTasks(s.tasks());
  return (
    <section class="card panel" aria-label="Inbox">
      <div class="card-head">
        <h3 class="eyebrow">Inbox{list.length > 0 && <span class="badge muted">{list.length}</span>}</h3>
      </div>
      <QuickAdd day={null} label="Add a task to the inbox" placeholder="Capture it now, plan it later" compact />
      <TaskList
        day={null} tasks={list} moveTo={{ key: planDay, label: fmtPlanDay(planDay, now) }}
        empty={<p class="sub small inbox-empty">Ideas and errands with no day yet land here. Drag one onto a day, or use the arrow.</p>}
      />
    </section>
  );
}

/* ---------- the plan for one day ---------- */

export function Plan() {
  const { planDay, reorder } = useUi();
  const s = useData();
  const now = useNow(30_000);
  const today = todayKey(now);
  const key = planDay < today ? today : planDay;

  // A plan left open past midnight must never sit on a day that is over.
  useEffect(() => {
    if (planDay < today) ui.set({ planDay: today });
  }, [planDay, today]);

  const tasks = s.tasks();
  const { open, done } = tasksOn(tasks, key);
  const isToday = key === today;
  const isTomorrow = key === tomorrowKey(now);
  const next = addDaysKey(key, 1);

  return (
    <div class="plan-grid">
      <div class="plan-strip show-sm"><WeekAhead selected={key} strip /></div>
      <section class="card plan-main" aria-label={`Plan for ${fmtPlanDay(key, now)}`}>
        <header class="day-head">
          <div class="day-title">
            <h2>{isToday || isTomorrow ? dayLabel(fromDayKey(key), now) : fmtPlanDay(key, now)}</h2>
            <span class="date">{fmtDayLong(fromDayKey(key))}</span>
          </div>
          <div class="day-nav">
            <button type="button" class="icon-btn hide-sm" aria-label="Previous day" title="Previous day ([)" disabled={isToday} onClick={() => shiftPlanDay(-1)}><Icon name="left" /></button>
            <button type="button" class="icon-btn hide-sm" aria-label="Next day" title="Next day (])" onClick={() => shiftPlanDay(1)}><Icon name="right" /></button>
            <button type="button" class="btn sm hide-sm" aria-pressed={isToday} onClick={() => ui.set({ planDay: today })}>Today</button>
            <button type="button" class="btn sm hide-sm" aria-pressed={isTomorrow} onClick={planTomorrow}>Tomorrow</button>
            {open.length > 1 && (
              <button type="button" class="btn sm show-sm" aria-pressed={reorder} onClick={() => ui.set({ reorder: !reorder })}>
                <Icon name={reorder ? 'check' : 'switch'} size={14} /> {reorder ? 'Done' : 'Reorder'}
              </button>
            )}
            <input
              class="ctl date-ctl sm hide-sm" type="date" aria-label="Jump to a date" min={today} value={key}
              onInput={(e) => {
                const v = e.currentTarget.value;
                if (isDayKey(v) && v >= today) ui.set({ planDay: v });
              }}
            />
          </div>
        </header>

        <div class="plan-body">
          <LoadMeter day={key} />
          <QuickAdd day={key} label={`Add a task for ${fmtPlanDay(key, now)}`} focusEvent />
          <Rollover />
          <TaskList
            day={key} tasks={open} moveTo={{ key: next, label: fmtPlanDay(next, now) }}
            empty={!done.length ? (
              <div class="plan-empty">
                <strong>Nothing planned for {fmtPlanDay(key, now).toLowerCase()} yet</strong>
                <p class="sub">Start with the one to three things that would make the day a success, then fill the gaps. Estimates show you how full the day gets.</p>
              </div>
            ) : (
              <p class="sub small plan-clear">Everything planned for {fmtPlanDay(key, now).toLowerCase()} is done.</p>
            )}
          />
          {done.length > 0 && (
            <details class="done-sect">
              <summary>Done <span class="badge muted">{done.length}</span></summary>
              <TaskList day={key} tasks={done} readonly />
            </details>
          )}
        </div>
      </section>

      <aside class="plan-side">
        <div class="hide-sm"><WeekAhead selected={key} /></div>
        <Inbox planDay={key} />
      </aside>
    </div>
  );
}

/* ---------- the card on Today ---------- */

const SHOWN = 6;

export function TodayTasks() {
  const { day } = useUi();
  const s = useData();
  const now = useNow(30_000);
  const key = dayKey(day);
  const today = todayKey(now);
  const isToday = key === today;
  const tasks = s.tasks();
  const { open, done } = tasksOn(tasks, key);
  const cap = s.snap.prefs.planHours * 60;
  const tomorrow = dayLoad(tasks, tomorrowKey(now), cap);
  const hour = new Date(now).getHours();
  const evening = hour >= Math.max(16, s.snap.prefs.dayEndHour - 5);
  const total = open.length + done.length;

  if (!isToday && total === 0) return null;

  const shown = open.slice(0, SHOWN);
  const hidden = open.length - shown.length;

  return (
    <section class="card panel today-tasks" aria-label={isToday ? 'Today’s plan' : `Tasks for ${dayLabel(day, now)}`}>
      <div class="card-head">
        <h3 class="eyebrow">{isToday ? 'Today’s plan' : `${dayLabel(day, now)}’s tasks`}</h3>
        {total > 0 && <span class="sub small">{done.length} of {total} done</span>}
      </div>
      {isToday && <Rollover />}
      {isToday && <QuickAdd day={key} label="Add a task for today" compact />}
      <TaskList
        day={key} tasks={shown} readonly={!isToday}
        moveTo={isToday ? { key: tomorrowKey(now), label: 'tomorrow' } : undefined}
        empty={isToday && !done.length ? <p class="sub small tt-empty">Nothing planned yet. Add a task above, or plan it the evening before.</p> : undefined}
      />
      {hidden > 0 && (
        <button type="button" class="link-btn" onClick={() => ui.set({ view: 'plan', planDay: key })}>
          {hidden} more in Plan
        </button>
      )}
      {done.length > 0 && (
        <details class="done-sect">
          <summary>Done <span class="badge muted">{done.length}</span></summary>
          <TaskList day={key} tasks={done} readonly />
        </details>
      )}
      {isToday && (
        <button type="button" class={`plan-tomorrow${evening && tomorrow.count === 0 ? ' nudge' : ''}`} onClick={planTomorrow}>
          <Icon name="plan" size={18} />
          <span class="pt-text">
            <strong>{evening && tomorrow.count === 0 ? 'Set up tomorrow before you switch off' : 'Plan tomorrow'}</strong>
            <span class="sub small">
              {tomorrow.count ? `${plural(tomorrow.count, 'task')} · ${fmtEstimate(tomorrow.planned)} planned` : 'Nothing planned yet'}
            </span>
          </span>
          <Icon name="right" size={16} />
        </button>
      )}
    </section>
  );
}
