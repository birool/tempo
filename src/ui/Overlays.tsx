import { T, t } from '../i18n';
import { useEffect, useRef } from 'preact/hooks';
import { awayAsBreak, awayKeep, awayStop, clearSampleDay, stopTimer, togglePause } from '../actions';
import { entryDetails } from '../core/fields';
import { activeMs, fmtClock, fmtDuration, fmtTime, isPaused } from '../core/time';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { useModal } from './dialog';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

/* ---------- toast ---------- */

export function ToastHost() {
  const { toast } = useUi();
  return (
    <div class="toast-host" role="status" aria-live="polite">
      {toast && (
        <div class="toast" key={toast.key}>
          <span class="toast-msg">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              class="toast-action"
              onClick={() => {
                const run = toast.action!.run;
                ui.dismissToast();
                run();
              }}
            >
              {toast.action.label}
            </button>
          )}
          {toast.extra && (
            <button
              type="button"
              class="toast-action"
              onClick={() => {
                const run = toast.extra!.run;
                ui.dismissToast();
                run();
              }}
            >
              {toast.extra.label}
            </button>
          )}
          <button type="button" class="toast-x" aria-label={t('Dismiss')} onClick={() => ui.dismissToast()}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- sample day ---------- */

export function SampleBanner() {
  const s = useData();
  if (!s.hasSamples()) return null;
  return (
    <div class="banner" role="region" aria-label={t('Sample day')}>
      <span>
        <Icon name="sparkle" size={15} /> {t('This is a sample day so you can see how Tempo works. It goes away when you track your first activity.')}
      </span>
      <button
        type="button"
        class="btn sm"
        onClick={() => {
          clearSampleDay();
          ui.toast(t('Sample day cleared'));
        }}
      >
        {t('Clear sample day')}
      </button>
    </div>
  );
}

/* ---------- forgotten timer ---------- */

export function AwayBanner() {
  const s = useData();
  const e = s.running();
  const a = s.away;
  if (!e || !a) return null;
  return (
    <section class="banner away" role="region" aria-label={t('Timer was left running')}>
      <div class="away-text">
        <strong>{t('Still working on “{entryName}”?', { entryName: entryName(e) })}</strong>
        <span>
          {t('Tempo last saw you at {fmtTime}, {fmtDuration} ago. The timer kept running.', { fmtTime: fmtTime(a.from), fmtDuration: fmtDuration(a.to - a.from) })}
        </span>
      </div>
      <div class="away-actions">
        <button type="button" class="btn sm" onClick={awayAsBreak}>
          <Icon name="cup" size={14} /> {t('Count as a break')}
        </button>
        <button type="button" class="btn sm" onClick={awayStop}>
          <Icon name="stop" size={12} /> {t('Stop at {fmtTime}', { fmtTime: fmtTime(a.from) })}
        </button>
        <button type="button" class="btn sm primary" onClick={awayKeep}>
          {t('Keep running')}
        </button>
      </div>
    </section>
  );
}

/* ---------- focus mode ---------- */

export function FocusMode() {
  const s = useData();
  const now = useNow(1000);
  const e = s.running();
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    exit.current?.focus();
  }, []);
  if (!e) return null;
  const cat = s.category(e.categoryId);
  const paused = isPaused(e);
  const details = entryDetails(e, cat, 3);
  return (
    <div class={`focus-overlay${paused ? ' paused' : ''}`} role="dialog" aria-modal="true" aria-label={t('Focus mode')}>
      <div class="focus-inner">
        <span class="focus-cat">
          <span class="swatch" style={{ background: catColor(cat) }} />
          {cat?.name ?? t('No category')}
        </span>
        <div class="focus-clock" role="timer" aria-label={t('Elapsed time')}>{fmtClock(activeMs(e, now))}</div>
        <h2 class="focus-title">{entryName(e)}</h2>
        {details.length > 0 && <p class="focus-details">{details.join(' · ')}</p>}
        <p class="focus-sub">{paused ? t('On a break') : t('Started {time}', { time: fmtTime(e.start) })}</p>
        <div class="actions center">
          <button type="button" class="btn lg" onClick={togglePause}>
            <Icon name={paused ? 'play' : 'pause'} size={15} /> {paused ? t('Resume') : t('Pause')}
          </button>
          <button type="button" class="btn stop lg" onClick={() => stopTimer()}>
            <Icon name="stop" size={14} /> {t('Stop & save')}
          </button>
          <button type="button" class="btn ghost lg" ref={exit} onClick={() => ui.set({ focus: false })}>
            {t('Leave focus')} <kbd>{t('Esc')}</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- keyboard shortcuts ---------- */

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: [MOD, 'K'], label: T('Capture, search and commands') },
  { keys: [MOD, '↵'], label: T('Start the timer, or stop and save the running one') },
  { keys: ['P'], label: T('Pause or resume') },
  { keys: ['F'], label: T('Focus mode') },
  { keys: ['N'], label: T('Add an entry by hand') },
  { keys: ['A'], label: T('Add a task') },
  { keys: ['D'], label: T('Plan your days') },
  { keys: ['O'], label: T('Open projects') },
  { keys: ['T'], label: T('Go to Today') },
  { keys: ['L'], label: T('Go to Log') },
  { keys: ['['], label: T('Previous day (Today, Plan)') },
  { keys: [']'], label: T('Next day (Today, Plan)') },
  { keys: ['I'], label: T('Go to Insights') },
  { keys: ['/'], label: T('Search') },
  { keys: ['?'], label: T('Show this list') },
  { keys: ['Esc'], label: T('Close a dialog or leave focus mode') },
];

export function ShortcutsDialog() {
  const { shortcuts } = useUi();
  return shortcuts ? <ShortcutsInner /> : null;
}

function ShortcutsInner() {
  const close = () => ui.set({ shortcuts: false });
  const m = useModal(close);
  return (
    <dialog class="sheet small" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-labelledby="sc-title">
      <div class="dlg">
        <header class="dlg-head">
          <h2 id="sc-title">{t('Keyboard shortcuts')}</h2>
          <button type="button" class="icon-btn" aria-label={t('Close')} onClick={close}>
            <Icon name="x" />
          </button>
        </header>
        <dl class="shortcuts">
          {SHORTCUTS.map((x) => (
            <div class="sc-row" key={x.label}>
              <dt>{t(x.label)}</dt>
              <dd>
                {x.keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p class="hint">{t('Single-key shortcuts work when you are not typing in a field.')}</p>
      </div>
    </dialog>
  );
}
