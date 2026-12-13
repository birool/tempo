import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { applyRoutine, fillGap, placeInboxItem, restGap } from '../actions';
import { routineForGap } from '../core/routine';
import { fitsGap } from '../core/inbox';
import { gapKey, reviewGaps } from '../core/gaps';
import { suggestForGap } from '../core/suggest';
import { fmtDuration, fmtTime } from '../core/time';
import { entryName } from './helpers';
import { useData, useNow } from './hooks';
import { Icon } from './icons';
import { isGapSetAside, restoreGap, setAsideGap, useQuiet } from './quiet';
import { ui } from './ui-state';

/**
 * Unrecorded periods, offered gently. Each one can be filled with a likely activity in one tap (saved as an estimate),
 * marked as rest, opened to fill in detail, or simply left alone: unrecorded time is not wasted time.
 */
export function GapPanel({ day }: { day: number }) {
  const s = useData();
  const now = useNow(60_000);
  useQuiet();
  const [open, setOpen] = useState(true);
  const entries = s.entries();
  const gaps = reviewGaps(entries, day, now, s.snap.prefs, isGapSetAside);
  if (!gaps.length) return null;
  const shown = [...gaps].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 3).sort((a, b) => a.start - b.start);
  const hidden = gaps.length - shown.length;
  const around = (g: { start: number; end: number }) => {
    const before = entries.filter((e) => e.end !== null && Math.abs((e.end as number) - g.start) < 90_000)[0];
    const after = entries.filter((e) => Math.abs(e.start - g.end) < 90_000)[0];
    return before && after ? `${entryName(before)} → ${entryName(after)}` : before ? t('After {name}', { name: entryName(before) }) : after ? t('Before {name}', { name: entryName(after) }) : '';
  };

  return (
    <section class="gap-panel" aria-label={t('Unrecorded time')}>
      <button type="button" class="gap-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="clock" size={14} />
        <span>{gaps.length === 1 ? t('1 unrecorded period') : t('{n} unrecorded periods', { n: gaps.length })}</span>
        <span class="sub small">{t('Not every minute needs an entry')}</span>
        <span class="spacer" />
        <span role="link" tabIndex={0} class="link-btn" onClick={(e) => { e.stopPropagation(); ui.openReconstruct(day); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); ui.openReconstruct(day); } }}>{t('Recall what happened')}</span>
        <Icon name={open ? 'up' : 'down'} size={14} />
      </button>
      {open && (
        <ul class="gap-list">
          {shown.map((g) => {
            const sugg = suggestForGap(entries, g, now, 2);
            const fromInbox = s.inboxItems().filter((x) => fitsGap(x, g)).slice(0, 2);
            const key = gapKey(g);
            const routine = routineForGap(entries, g, now);
            return (
              <li key={key} class="gap-item">
                <div class="gap-when">
                  <strong>{fmtTime(g.start)}–{fmtTime(g.end)}</strong>
                  <span class="sub">{fmtDuration(g.end - g.start)}</span>
                  {around(g) && <span class="sub small">{around(g)}</span>}
                </div>
                <div class="gap-acts">
                  {fromInbox.map((x) => (
                    <button type="button" class="btn sm primary-soft" key={x.id} title={t('From your inbox. Opens so you can set the time.')} onClick={() => placeInboxItem(x.id, g)}>
                      <Icon name="plus" size={12} /> {entryName(x)}…
                    </button>
                  ))}
                  {sugg.map((x) => (
                    <button type="button" class="btn sm" key={x.title + x.categoryId} title={t('{reason}. Saved as an estimate.', { reason: x.reason })} onClick={() => fillGap(g, x)}>
                      {x.title || t('Same as before')}
                    </button>
                  ))}
                  {routine && (
                    <button
                      type="button" class="btn sm primary-soft"
                      title={t('{join}. Saved as estimates; one Undo removes them all.', { join: routine.items.map((i) => i.title).join(', ') })}
                      onClick={() => applyRoutine(routine)}
                    >
                      {t('Repeat {label}', { label: routine.label })}
                    </button>
                  )}
                  <button type="button" class="btn sm" onClick={() => restGap(g)}>{t('Rest')}</button>
                  <button type="button" class="btn sm" onClick={() => ui.openNew({ start: g.start, end: g.end, gap: true })}>{t('Fill in…')}</button>
                  <button
                    type="button" class="btn sm ghost" aria-label={t('Leave {fmtTime} to {fmtTime2} unrecorded', { fmtTime: fmtTime(g.start), fmtTime2: fmtTime(g.end) })}
                    onClick={() => { setAsideGap(key); ui.toast(t('Left unrecorded'), { label: t('Undo'), run: () => restoreGap(key) }); }}
                  >
                    {t('Leave it')}
                  </button>
                </div>
              </li>
            );
          })}
          {hidden > 0 && <li class="sub small">{t('and {hidden} more, shown on the timeline', { hidden })}</li>}
        </ul>
      )}
    </section>
  );
}
