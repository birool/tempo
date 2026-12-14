import { t, tn } from '../i18n';
import { useMemo } from 'preact/hooks';
import { setDayChange } from '../actions';
import { clockText, suggestDayChange } from '../core/dayboundary';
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
    <section class="card nudge" aria-label={t('Suggestion')}>
      <Icon name="moon" size={18} />
      <div class="nudge-main">
        <strong>{t('Your days run past midnight')}</strong>
        <p class="sub small">{tn(sug.days, 'Over {n} day you were usually quiet from about {clockText} to {clockText2}. Starting your day at {clockText3} keeps each evening and its night together. Nothing you saved moves.', 'Over {n} days you were usually quiet from about {clockText} to {clockText2}. Starting your day at {clockText3} keeps each evening and its night together. Nothing you saved moves.', { clockText: clockText(sug.quietFrom), clockText2: clockText(sug.quietTo), clockText3: clockText(sug.minutes) })}</p>
      </div>
      <div class="nudge-actions">
        <button type="button" class="btn sm primary" onClick={() => setDayChange(sug.minutes)}>{t('Start days at {clockText}', { clockText: clockText(sug.minutes) })}</button>
        <button type="button" class="btn sm ghost" onClick={() => ui.openMyDay('day')}>{t('Choose…')}</button>
        <button type="button" class="btn sm ghost" onClick={() => skipSuggestion(`daychange:${sug.minutes}`)}>{t('Not now')}</button>
      </div>
    </section>
  );
}
