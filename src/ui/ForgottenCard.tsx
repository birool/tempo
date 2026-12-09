import { useState } from 'preact/hooks';
import { endForgotten } from '../actions';
import { lastSeen } from '../core/persist';
import { detectForgotten } from '../core/forgotten';
import { DAY, HOUR, fmtDuration, fmtTime, toLocalInput } from '../core/time';
import { entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { isSnoozed, snooze, useQuiet } from './quiet';
import { ui } from './ui-state';

const WHY = {
  long: 'This has been running longer than usual.',
  overnight: 'This has been running since yesterday.',
  paused: 'This has been paused for a while.',
};

/**
 * A calm question, not an alert: "Are you still doing this?" It only appears on Today, only for a timer that looks
 * forgotten, and every choice is the user's. Nothing changes until one is picked, and each choice can be undone.
 */
export function ForgottenCard() {
  const s = useData();
  const now = useNow(60_000);
  const { catchUp } = useUi();
  useQuiet();
  const [custom, setCustom] = useState(false);
  const [time, setTime] = useState('');
  const f = detectForgotten(s.entries(), s.running(), now, lastSeen(), s.categories());
  if (!f || isSnoozed(f.entry.id, now) || catchUp) return null;
  const name = entryName(f.entry);
  const startStr = toLocalInput(f.entry.start);
  /** A clock time after the start: today's date as the entry began, or the next day if it is earlier (a timer left overnight). */
  const pick = (v: string): number => {
    const m = /^(\d{2}):(\d{2})$/.exec(v);
    if (!m) return NaN;
    const d = new Date(f.entry.start);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d.getTime() <= f.entry.start ? d.getTime() + DAY : d.getTime();
  };
  const customAt = time ? pick(time) : NaN;
  const valid = !Number.isNaN(customAt) && customAt > f.entry.start && customAt <= now;

  return (
    <section class="card panel forgot" aria-label="Is this timer still going?">
      <h3 class="eyebrow"><Icon name="alert" size={13} /> Still going?</h3>
      <p class="forgot-q"><strong>{name}</strong> has been running for {fmtDuration(f.elapsed)}.</p>
      <p class="sub small">
        {WHY[f.reason]}{f.typical ? ` It usually takes you about ${fmtDuration(f.typical)}.` : ''} Nothing changes unless you choose.
      </p>
      <div class="forgot-actions">
        <button type="button" class="btn sm" onClick={() => snooze(f.entry.id, Date.now() + 90 * 60_000)}>Yes, still on it</button>
        {f.options.map((o) => (
          <button type="button" class="btn sm primary-soft" key={o.at} title={o.why} onClick={() => endForgotten(f.entry.id, o.at, true)}>
            End at {fmtTime(o.at)} <span class="sub small">· {o.label}</span>
          </button>
        ))}
        <button type="button" class="btn sm primary-soft" onClick={() => ui.openCatchUp(f.entry.id)} title="Show what happened since, in one place">Catch up…</button>
        <button type="button" class="btn sm" onClick={() => { setCustom(!custom); if (!time) setTime(toLocalInput(Math.min(now, f.entry.start + HOUR)).slice(11)); }} aria-expanded={custom}>
          Pick the time…
        </button>
      </div>
      {custom && (
        <div class="forgot-custom">
          <label class="sr" for="forgot-time">End time</label>
          <input id="forgot-time" class="ctl mono" type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          <button type="button" class="btn sm primary" disabled={!valid} onClick={() => { endForgotten(f.entry.id, pick(time), false); setCustom(false); }}>End here</button>
          {time && !valid && <span class="sub small">Pick a time after {startStr.slice(11)} and not in the future.</span>}
        </div>
      )}
    </section>
  );
}

