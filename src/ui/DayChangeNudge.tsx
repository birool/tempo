import { useMemo } from 'preact/hooks';
import { setDayChange } from '../actions';
import { clockText, suggestDayChange } from '../core/dayboundary';
import { plural } from './helpers';
import { useData, useNow } from './hooks';
import { Icon } from './icons';
import { isSkipped, skipSuggestion, useQuiet } from './quiet';
import { ui } from './ui-state';

/** Offered once, quietly, when the tracked days show someone is up past midnight. Never changes anything by itself. */
export function DayChangeNudge() {
  const s = useData();
  const now = useNow(300_000);
  useQuiet();
  const current = s.snap.prefs.dayChange ?? 0;
  const sug = useMemo(() => suggestDayChange(s.entries(), s.categories(), now), [s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sug || sug.minutes === current || sug.minutes === 0 || sug.days < 4 || isSkipped(`daychange:${sug.minutes}`)) return null;
  return (
    <section class="card nudge" aria-label="Suggestion">
      <Icon name="moon" size={18} />
      <div class="nudge-main">
        <strong>Your days run past midnight</strong>
        <p class="sub small">Over {plural(sug.days, 'day')} you were usually quiet from about {clockText(sug.quietFrom)} to {clockText(sug.quietTo)}. Starting your day at {clockText(sug.minutes)} keeps each evening and its night together. Nothing you saved moves.</p>
      </div>
      <div class="nudge-actions">
        <button type="button" class="btn sm primary" onClick={() => setDayChange(sug.minutes)}>Start days at {clockText(sug.minutes)}</button>
        <button type="button" class="btn sm ghost" onClick={() => ui.openMyDay('day')}>Choose…</button>
        <button type="button" class="btn sm ghost" onClick={() => skipSuggestion(`daychange:${sug.minutes}`)}>Not now</button>
      </div>
    </section>
  );
}
