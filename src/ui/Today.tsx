import { goToday, shiftDay } from '../actions';
import { dayStats, recentDays } from '../core/stats';
import { dayObservations } from '../core/observations';
import { estimatedMs } from '../core/provenance';
import { MIN, atHour, dayLabel, fmtDayLong, fmtDuration, startOfDay } from '../core/time';
import { catColor, entryName, plural } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { GoalsCard } from './Goals';
import { TodayTasks } from './Plan';
import { CatchUpInline } from './CatchUpInline';
import { ForgottenCard } from './ForgottenCard';
import { InboxCard } from './InboxCard';
import { DayChangeNudge } from './DayChangeNudge';
import { GapPanel } from './GapPanel';
import { SmartStart, TimerCard } from './TimerCard';
import { Timeline, addEntryDefaults } from './Timeline';
import { ui } from './ui-state';

function DaySummary({ day }: { day: number }) {
  const s = useData();
  const now = useNow(10_000);
  const st = dayStats(s.entries(), day, now);
  const top = st.byCategory.slice(0, 5);
  const rest = st.byCategory.slice(5).reduce((n, c) => n + c.ms, 0);
  const rows = [
    ...top.map((c) => {
      const cat = s.category(c.categoryId);
      return { key: c.categoryId ?? 'none', name: cat?.name ?? 'No category', color: catColor(cat), ms: c.ms };
    }),
    ...(rest > 0 ? [{ key: 'other', name: 'Other', color: 'var(--k-none)', ms: rest }] : []),
  ];
  const noticed = dayObservations(s.entries(), s.tasks(), s.categories(), day, now);
  const guess = estimatedMs(s.entries(), day, day + 86_400_000, now);
  const sub = st.sessions
    ? `${plural(st.sessions, 'session')}${st.breaks >= MIN ? ` · ${fmtDuration(st.breaks)} on breaks` : ''}${guess >= MIN ? ` · ${fmtDuration(guess)} estimated` : ''}`
    : 'Nothing tracked yet';

  return (
    <section class="card panel" aria-label="Day summary">
      <h3 class="eyebrow">{dayLabel(day, now)} so far</h3>
      <div class="big">{st.total ? fmtDuration(st.total) : '0m'}</div>
      <p class="sub">{sub}</p>
      {rows.length > 0 && (
        <>
          <div class="stack" role="img" aria-label={`Time by category: ${rows.map((r) => `${r.name} ${fmtDuration(r.ms)}`).join(', ')}`}>
            {rows.map((r) => (
              <span key={r.key} style={{ flex: r.ms, background: r.color }} title={`${r.name} ${fmtDuration(r.ms)}`} />
            ))}
          </div>
          <ul class="legend">
            {rows.map((r) => (
              <li key={r.key}>
                <span class="swatch" style={{ background: r.color }} />
                <span class="nm">{r.name}</span>
                <span class="v">{fmtDuration(r.ms)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {noticed.length > 0 && (
        <div class="noticed" aria-label="Noticed">
          <h4 class="eyebrow">Noticed</h4>
          <ul>{noticed.map((o) => <li key={o.id}>{o.text}</li>)}</ul>
        </div>
      )}
      {st.sessions > 0 && (
        <button type="button" class="link-btn recap-link" onClick={() => ui.set({ view: 'insights', report: { mode: 'day', anchor: day + 12 * 3_600_000 } })}>
          See the full recap
        </button>
      )}
      {st.overlaps.count > 0 && st.overlaps.first && (
        <div class="notice">
          <Icon name="alert" size={15} />
          <span>
            {plural(st.overlaps.count, 'overlap')} on this day.
          </span>
          <button type="button" class="link-btn" onClick={() => ui.openEntry(st.overlaps.first!)}>
            Review {entryName(st.overlaps.first)}
          </button>
        </div>
      )}
    </section>
  );
}

function WeekCard() {
  const s = useData();
  const { day } = useUi();
  const now = useNow(30_000);
  const days = recentDays(s.entries(), startOfDay(now), 7, now);
  const max = Math.max(1, ...days.map((d) => d.ms));
  const total = days.reduce((n, d) => n + d.ms, 0);
  return (
    <section class="card panel" aria-label="Last seven days">
      <h3 class="eyebrow">Last 7 days</h3>
      <div class="big">{fmtDuration(total)}</div>
      <p class="sub">{total ? `About ${fmtDuration(total / 7)} a day` : 'Your week builds up here'}</p>
      <div class="week">
        {days.map((d) => {
          const hours = d.ms / 3_600_000;
          const label = new Date(d.day).toLocaleDateString([], { weekday: 'short' });
          return (
            <button
              type="button"
              key={d.day}
              class={`wcol${d.day === startOfDay(now) ? ' today' : ''}${d.day === day ? ' selected' : ''}`}
              aria-pressed={d.day === day}
              aria-label={`${label}, ${d.ms ? fmtDuration(d.ms) : 'nothing tracked'}. Show this day.`}
              onClick={() => ui.set({ day: d.day })}
            >
              <span class="wval">{d.ms ? hours.toFixed(1) : '–'}</span>
              <span class="wtrack">
                <span class="wbar" style={{ height: `${d.ms ? Math.max(4, Math.round((d.ms / max) * 100)) : 3}%` }} />
              </span>
              <span class="wday">{label}</span>
            </button>
          );
        })}
      </div>
      <p class="sub small">Hours per day. Pick a bar to open that day.</p>
    </section>
  );
}

export function Today() {
  const { day, catchUp } = useUi();
  const now = useNow(15_000);
  const isToday = day === startOfDay(now);
  const draft = isToday ? addEntryDefaults(now) : { start: atHour(day, 12), end: atHour(day, 12) + 30 * MIN };

  return (
    <div class="today-grid">
      <div class="area-timer">
        <TimerCard />
        <CatchUpInline />
        <ForgottenCard />
        <InboxCard />
        <DayChangeNudge />
        {/* The catch-up card already offers the same activities, so the "Switch to" row would only repeat it. */}
        {!catchUp && <SmartStart />}
        <TodayTasks />
      </div>
      <aside class="area-side">
        <DaySummary day={day} />
        <GoalsCard />
        <WeekCard />
      </aside>
      <section class="card day-card area-timeline" aria-label="Day timeline">
        <header class="day-head">
          <div class="day-title">
            <h2>{dayLabel(day, now)}</h2>
            <span class="date">{fmtDayLong(day)}</span>
          </div>
          <div class="day-nav">
            <button type="button" class="icon-btn" aria-label="Previous day" title="Previous day ([)" onClick={() => shiftDay(-1)}>
              <Icon name="left" />
            </button>
            <button type="button" class="icon-btn" aria-label="Next day" title="Next day (])" disabled={isToday} onClick={() => shiftDay(1)}>
              <Icon name="right" />
            </button>
            {!isToday && (
              <button type="button" class="btn sm" onClick={goToday}>
                Back to today
              </button>
            )}
            <button type="button" class="btn sm" onClick={() => ui.openReconstruct(day)} title="Describe what happened and get a proposed timeline">
              <Icon name="clock" size={14} /> Recall day
            </button>
            <button type="button" class="btn sm" onClick={() => ui.openNew(draft)}>
              <Icon name="plus" size={14} /> Add entry
            </button>
          </div>
        </header>
        <GapPanel day={day} />
        <Timeline />
      </section>
    </div>
  );
}
