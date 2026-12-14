import { locale, t, tn } from '../i18n';
import { useEffect } from 'preact/hooks';
import { planTomorrow, setPlanHours, shiftPlanDay } from '../actions';
import {
  addDaysKey, dayKey, dayLoad, fmtEstimate, fmtPlanDay, fromDayKey, inboxTasks, isDayKey, tasksOn, todayKey, tomorrowKey, weekAhead,
} from '../core/tasks';
import { dayLabel, fmtDayLong } from '../core/time';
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
  if (!load.count) line = t('Room for about {fmtEstimate} of focused work.', { fmtEstimate: fmtEstimate(load.capacity) });
  else if (load.over) line = t('{time} more than fits. Move something to another day, or trim an estimate.', { time: fmtEstimate(load.planned - load.capacity) });
  else if (load.free === 0) line = t('The day is exactly full.');
  else line = t('{time} still free.', { time: fmtEstimate(load.free) });
  if (load.unestimated > 0) line += ' ' + tn(load.unestimated, '{n} task without an estimate, so the real total is a little higher.', '{n} tasks without an estimate, so the real total is a little higher.');

  return (
    <div class={`load ${state}`}>
      <div class="load-top">
        <span class="load-num"><strong>{load.planned ? fmtEstimate(load.planned) : t('0m')}</strong> {t('planned')}</span>
        <span class="load-cap">
          {t('of')}
          <button type="button" class="mini" aria-label={t('Fewer hours in a day')} onClick={() => setPlanHours(hours - 0.5)} disabled={hours <= 1}><Icon name="left" size={13} /></button>
          <span class="mono" title={t('Focused hours you can realistically fit in a day')}>{hours}h</span>
          <button type="button" class="mini" aria-label={t('More hours in a day')} onClick={() => setPlanHours(hours + 0.5)} disabled={hours >= 16}><Icon name="right" size={13} /></button>
        </span>
      </div>
      <div class="meter load-meter" role="img" aria-label={t('{fmtEstimate} planned of {hours} hours', { fmtEstimate: fmtEstimate(load.planned), hours })}>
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
      <div class={strip ? 'ahead-strip' : 'ahead'} role={strip ? 'group' : undefined} aria-label={strip ? t('Pick a day to plan') : undefined}>
        {days.map((d) => {
          const date = new Date(fromDayKey(d.key));
          const label = d.key === today ? t('Today') : date.toLocaleDateString(locale(), { weekday: 'short' });
          const fill = Math.min(100, Math.round(d.load.fraction * 100));
          return (
            <button
              type="button" key={d.key} class={`acol${d.key === selected ? ' selected' : ''}${d.load.over ? ' over' : ''}`}
              aria-pressed={d.key === selected}
              aria-label={(fmtPlanDay(d.key, now) + ', ' + (d.open ? tn(d.open, '{n} task to do', '{n} tasks to do') : t('nothing planned')) + (d.load.over ? t(', more than fits') : '') + '. ' + t('Plan this day.'))}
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
    <section class="card panel" aria-label={t('The week ahead')}>
      <h3 class="eyebrow">{t('Week ahead')}</h3>
      {grid}
      <p class="sub small">{t('Open tasks per day. The bar shows how full the day is.')}</p>
    </section>
  );
}

/* ---------- the inbox ---------- */

function Inbox({ planDay }: { planDay: string }) {
  const s = useData();
  const now = useNow(60_000);
  const list = inboxTasks(s.tasks());
  return (
    <section class="card panel" aria-label={t('Inbox')}>
      <div class="card-head">
        <h3 class="eyebrow">{t('Inbox')}{list.length > 0 && <span class="badge muted">{list.length}</span>}</h3>
      </div>
      <QuickAdd day={null} label={t('Add a task to the inbox')} placeholder={t('Capture it now, plan it later')} compact />
      <TaskList
        day={null} tasks={list} moveTo={{ key: planDay, label: fmtPlanDay(planDay, now) }}
        empty={<p class="sub small inbox-empty">{t('Ideas and errands with no day yet land here. Drag one onto a day, or use the arrow.')}</p>}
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
      <section class="card plan-main" aria-label={t('Plan for {fmtPlanDay}', { fmtPlanDay: fmtPlanDay(key, now) })}>
        <header class="day-head">
          <div class="day-title">
            <h2>{isToday || isTomorrow ? dayLabel(fromDayKey(key), now) : fmtPlanDay(key, now)}</h2>
            <span class="date">{fmtDayLong(fromDayKey(key))}</span>
          </div>
          <div class="day-nav">
            <button type="button" class="icon-btn hide-sm" aria-label={t('Previous day')} title={t('Previous day ([)')} disabled={isToday} onClick={() => shiftPlanDay(-1)}><Icon name="left" /></button>
            <button type="button" class="icon-btn hide-sm" aria-label={t('Next day')} title={t('Next day (])')} onClick={() => shiftPlanDay(1)}><Icon name="right" /></button>
            <button type="button" class="btn sm hide-sm" aria-pressed={isToday} onClick={() => ui.set({ planDay: today })}>{t('Today')}</button>
            <button type="button" class="btn sm hide-sm" aria-pressed={isTomorrow} onClick={planTomorrow}>{t('Tomorrow')}</button>
            {open.length > 1 && (
              <button type="button" class="btn sm show-sm" aria-pressed={reorder} onClick={() => ui.set({ reorder: !reorder })}>
                <Icon name={reorder ? 'check' : 'switch'} size={14} /> {reorder ? t('Done') : t('Reorder')}
              </button>
            )}
            <input
              class="ctl date-ctl sm hide-sm" type="date" aria-label={t('Jump to a date')} min={today} value={key}
              onInput={(e) => {
                const v = e.currentTarget.value;
                if (isDayKey(v) && v >= today) ui.set({ planDay: v });
              }}
            />
          </div>
        </header>

        <div class="plan-body">
          <LoadMeter day={key} />
          <QuickAdd day={key} label={t('Add a task for {fmtPlanDay}', { fmtPlanDay: fmtPlanDay(key, now) })} focusEvent />
          <Rollover />
          <TaskList
            day={key} tasks={open} moveTo={{ key: next, label: fmtPlanDay(next, now) }}
            empty={!done.length ? (
              <div class="plan-empty">
                <strong>{t('Nothing planned for {toLowerCase} yet', { toLowerCase: fmtPlanDay(key, now).toLowerCase() })}</strong>
                <p class="sub">{t('Start with the one to three things that would make the day a success, then fill the gaps. Estimates show you how full the day gets.')}</p>
              </div>
            ) : (
              <p class="sub small plan-clear">{t('Everything planned for {toLowerCase} is done.', { toLowerCase: fmtPlanDay(key, now).toLowerCase() })}</p>
            )}
          />
          {done.length > 0 && (
            <details class="done-sect">
              <summary>{t('Done')} <span class="badge muted">{done.length}</span></summary>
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
    <section class="card panel today-tasks" aria-label={isToday ? t('Today’s plan') : t('Tasks for {day}', { day: dayLabel(day, now) })}>
      <div class="card-head">
        <h3 class="eyebrow">{isToday ? t('Today’s plan') : t('{day}’s tasks', { day: dayLabel(day, now) })}</h3>
        {total > 0 && <span class="sub small">{t('{length} of {total} done', { length: done.length, total })}</span>}
      </div>
      {isToday && <Rollover />}
      {isToday && <QuickAdd day={key} label={t('Add a task for today')} compact />}
      <TaskList
        day={key} tasks={shown} readonly={!isToday}
        moveTo={isToday ? { key: tomorrowKey(now), label: 'tomorrow' } : undefined}
        empty={isToday && !done.length ? <p class="sub small tt-empty">{t('Nothing planned yet. Add a task above, or plan it the evening before.')}</p> : undefined}
      />
      {hidden > 0 && (
        <button type="button" class="link-btn" onClick={() => ui.set({ view: 'plan', planDay: key })}>
          {t('{hidden} more in Plan', { hidden })}
        </button>
      )}
      {done.length > 0 && (
        <details class="done-sect">
          <summary>{t('Done')} <span class="badge muted">{done.length}</span></summary>
          <TaskList day={key} tasks={done} readonly />
        </details>
      )}
      {isToday && (
        <button type="button" class={`plan-tomorrow${evening && tomorrow.count === 0 ? ' nudge' : ''}`} onClick={planTomorrow}>
          <Icon name="plan" size={18} />
          <span class="pt-text">
            <strong>{evening && tomorrow.count === 0 ? t('Set up tomorrow before you switch off') : t('Plan tomorrow')}</strong>
            <span class="sub small">
              {tomorrow.count ? tn(tomorrow.count, '{n} task · {time} planned', '{n} tasks · {time} planned', { time: fmtEstimate(tomorrow.planned) }) : t('Nothing planned yet')}
            </span>
          </span>
          <Icon name="right" size={16} />
        </button>
      )}
    </section>
  );
}
