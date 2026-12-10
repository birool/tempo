import { useState } from 'preact/hooks';
import { endForgotten } from '../actions';
import { lastSeen } from '../core/persist';
import { detectForgotten } from '../core/forgotten';
import { HOUR, MIN, fmtDuration, fmtTime } from '../core/time';
import type { Forgotten } from '../core/forgotten';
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
  const f = detectForgotten(s.entries(), s.running(), now, lastSeen(), s.categories());
  if (!f || isSnoozed(f.entry.id, now) || catchUp) return null;
  const name = entryName(f.entry);
  return (
    <section class="card panel forgot" aria-label="Is this timer still going?">
      <h3 class="eyebrow"><Icon name="alert" size={13} /> Still going?</h3>
      <p class="forgot-q"><strong>{name}</strong> has been running for {fmtDuration(f.elapsed)}.</p>
      <p class="sub small">
        {WHY[f.reason]}{f.typical ? ` It usually takes you about ${fmtDuration(f.typical)}.` : ''} Nothing changes unless you choose.
      </p>
      <div class="forgot-actions">
        <button type="button" class="btn sm" onClick={() => snooze(f.entry.id, Date.now() + 90 * 60_000)}>Yes, still on it</button>
        <button type="button" class="btn sm primary-soft" onClick={() => ui.openCatchUp(f.entry.id)} title="Show what happened since, in one place">Catch up…</button>
      </div>
      <EndSlider f={f} now={now} />
    </section>
  );
}

/** Drag to the time it really ended, then "End here". Nothing changes until the button is pressed. */
function EndSlider({ f, now }: { f: Forgotten; now: number }) {
  const start = f.entry.start;
  const room = Math.max(1, Math.floor((now - start) / MIN));
  const first = f.options[0]?.at ?? Math.min(now, start + (f.typical ?? HOUR));
  const [min, setMin] = useState(() => { const st = room > 180 ? 5 : 1; return Math.min(room, Math.max(st, Math.round((first - start) / MIN / st) * st)); });
  const v = Math.min(min, room);
  const at = start + v * MIN;
  return (
    <div class="forgot-end">
      <label class="sr" for="forgot-slide">Drag to the time it really ended</label>
      <input id="forgot-slide" class="cu-slider" type="range" min={room > 180 ? 5 : 1} max={room} step={room > 180 ? 5 : 1} value={v} onInput={(e) => setMin(Number(e.currentTarget.value))} aria-valuetext={`Ends at ${fmtTime(at)}, after ${fmtDuration(v * MIN)}`} />
      <span class="forgot-at mono" aria-hidden="true">{fmtTime(at)}</span>
      <button type="button" class="btn sm primary" onClick={() => endForgotten(f.entry.id, at, false)}>End here</button>
    </div>
  );
}

