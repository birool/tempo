import { getLang, setLang, T, t } from '../i18n';
import { useLang } from '../i18n/hook';
import { useEffect, useRef } from 'preact/hooks';
import { shiftDay, shiftPlanDay, stopTimer, togglePause } from '../actions';
import { store } from '../app';
import { activeMs, fmtClock, isPaused, startOfDay } from '../core/time';
import type { SyncState } from '../core/state';
import { CategoryManager } from './CategoryManager';
import { GoalEditor } from './Goals';
import { Insights } from './Insights';
import { EntrySheet } from './EntrySheet';
import { ReconstructDialog } from './ReconstructDialog';
import { MyDayDialog } from './MyDayDialog';
import { VoiceCard } from './VoiceCard';
import { openVoice } from './voice';
import { catColor, entryName, isTyping } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon } from './icons';
import { Log } from './Log';
import { Plan } from './Plan';
import { ProjectEditor, Projects } from './Projects';
import { AwayBanner, FocusMode, SampleBanner, ShortcutsDialog, ToastHost } from './Overlays';
import { Palette } from './Palette';
import { toggleTheme } from './theme';
import { MOD } from './TimerCard';
import { TaskEditor } from './Tasks';
import { Today } from './Today';
import { addEntryDefaults } from './Timeline';
import { ui, type View } from './ui-state';

const SYNC: Record<SyncState, { text: string; title: string }> = {
  local: { text: T('On this device'), title: T('Entries are saved in this browser only') },
  connecting: { text: T('Connecting'), title: T('Looking for your saved entries') },
  synced: { text: T('Synced'), title: T('Saved to your account and up to date') },
  saving: { text: T('Saving'), title: T('Saving your latest change') },
  error: { text: T('Offline'), title: T('Your latest change is kept here and will be sent again shortly') },
};

function SyncPill() {
  const s = useData();
  const info = SYNC[s.sync];
  return (
    <span class="sync" data-s={s.sync} title={t(info.title)}>
      <i aria-hidden="true" />
      <span class="sync-txt">{t(info.text)}</span>
    </span>
  );
}

/** The running timer, always reachable from any screen. */
function MiniTimer() {
  const s = useData();
  const now = useNow(1000);
  const e = s.running();
  if (!e) return null;
  const paused = isPaused(e);
  return (
    <div class={`mini-timer${paused ? ' paused' : ''}`} role="region" aria-label={t('Running timer')}>
      <button type="button" class="mt-main" onClick={() => ui.set({ view: 'today' })} title={t('Go to Today')}>
        <span class="swatch" style={{ background: catColor(s.category(e.categoryId)) }} />
        <span class="mt-title">{entryName(e)}</span>
        <span class="mt-clock mono">{fmtClock(activeMs(e, now))}</span>
      </button>
      <button type="button" class="icon-btn" aria-label={paused ? t('Resume') : t('Pause')} onClick={togglePause}>
        <Icon name={paused ? 'play' : 'pause'} size={15} />
      </button>
      <button type="button" class="icon-btn" aria-label={t('Catch up')} title={t('Reconstruct forgotten time')} onClick={() => ui.openCatchUp(e.id)}>
        <Icon name="clock" size={15} />
      </button>
      <button type="button" class="icon-btn stop" aria-label={t('Stop and save')} onClick={() => stopTimer()}>
        <Icon name="stop" size={13} />
      </button>
    </div>
  );
}

const NAV: { view: View; label: string; icon: 'today' | 'plan' | 'folder' | 'log' | 'chart' }[] = [
  { view: 'today', label: T('Today'), icon: 'today' },
  { view: 'plan', label: T('Plan'), icon: 'plan' },
  { view: 'projects', label: T('Projects'), icon: 'folder' },
  { view: 'log', label: T('Log'), icon: 'log' },
  { view: 'insights', label: T('Insights'), icon: 'chart' },
];

/** On a phone the bar holds four places around the capture button. The log is one tap from Insights and the capture bar. */
const MOBILE_NAV = NAV.filter((n) => n.view !== 'log');

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog or field that already acted on this key (and closed itself) must not trigger a second action here.
      if (e.defaultPrevented) return;
      const u = ui.state;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.set({ palette: !u.palette });
        return;
      }
      if (e.key === 'Escape' && u.focus && !u.palette && !u.sheet && !u.shortcuts && !u.catEditor && !u.goalEditor && !u.taskEditor && !u.projectEditor && !u.myDay) {
        ui.set({ focus: false });
        return;
      }
      if (u.palette || u.sheet || u.shortcuts || u.catEditor || u.goalEditor || u.taskEditor || u.projectEditor || u.myDay) return;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        if (ui.state.focus) ui.set({ focus: false });
        if (store.running()) stopTimer();
        else {
          const wasToday = u.view === 'today';
          if (!wasToday) ui.set({ view: 'today' });
          window.setTimeout(() => window.dispatchEvent(new Event('tempo:submit-start')), wasToday ? 0 : 80);
        }
        return;
      }
      if (mod || e.altKey || isTyping(e.target)) return;
      const running = !!store.running();
      switch (e.key) {
        case 'p': if (running) { e.preventDefault(); togglePause(); } break;
        case 'f': if (running) { e.preventDefault(); ui.set({ focus: true }); } break;
        case 'n': e.preventDefault(); ui.openNew(addEntryDefaults(Date.now())); break;
        case 'a': {
          // Adding a task always happens on the Plan screen, where the day it lands on is in view.
          e.preventDefault();
          const onPlan = u.view === 'plan';
          if (!onPlan) ui.set({ view: 'plan' });
          window.setTimeout(() => window.dispatchEvent(new Event('tempo:focus-task')), onPlan ? 0 : 80);
          break;
        }
        case 'd': ui.set({ view: 'plan' }); break;
        case 'o': ui.openProject(null); break;
        case 't': ui.set({ view: 'today' }); break;
        case 'l': ui.set({ view: 'log' }); break;
        case 'i': ui.set({ view: 'insights' }); break;
        case '[': if (u.view === 'today') shiftDay(-1); else if (u.view === 'plan') shiftPlanDay(-1); break;
        case ']': if (u.view === 'today') shiftDay(1); else if (u.view === 'plan') shiftPlanDay(1); break;
        case '/': e.preventDefault(); ui.set({ palette: true }); break;
        case '?': e.preventDefault(); ui.set({ shortcuts: true }); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function AppInner() {
  const s = useData();
  const u = useUi();
  const shell = useRef<HTMLDivElement>(null);
  const running = s.running();
  useShortcuts();

  // Leaving focus mode when the timer ends, and keeping the page behind it inert while it is open.
  useEffect(() => {
    if (u.focus && !running) ui.set({ focus: false });
  }, [u.focus, running]);
  useEffect(() => {
    const el = shell.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = u.focus;
  }, [u.focus]);
  // The day shown is always today when the app is opened on another day.
  useEffect(() => {
    if (u.day > startOfDay(Date.now())) ui.set({ day: startOfDay(Date.now()) });
  }, [u.day]);

  return (
    <>
      <div class="app" ref={shell}>
        <a class="skip" href="#main">{t('Skip to content')}</a>
        <div class="sticky-top">
        <header class="topbar">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true"><Icon name="clock" size={16} /></span>
            <span class="brand-name">{t('Tempo')}</span>
          </div>
          <h1 class="m-title">{t(NAV.find((n) => n.view === u.view)?.label ?? '')}</h1>
          <nav class="nav" aria-label={t('Sections')}>
            {NAV.map((n) => (
              <button key={n.view} type="button" class="nav-btn" aria-current={u.view === n.view ? 'page' : undefined} onClick={() => ui.set({ view: n.view })}>
                {t(n.label)}
              </button>
            ))}
          </nav>
          <button type="button" class="capture-btn" onClick={() => ui.set({ palette: true })} aria-label={t('Capture, search or run a command')}>
            <Icon name="search" size={16} />
            <span class="capture-text">{t('Capture or search')}</span>
            <span class="kbd-hint" aria-hidden="true"><kbd>{MOD}</kbd><kbd>K</kbd></span>
          </button>
          <div class="top-tools">
            <SyncPill />
            <button type="button" class="icon-btn lang-btn" aria-label={t('Switch language')} title={getLang() === 'tr' ? t('English') : 'Türkçe'} onClick={() => setLang(getLang() === 'tr' ? 'en' : 'tr')}>
              {getLang() === 'tr' ? 'EN' : 'TR'}
            </button>
            <button type="button" class="icon-btn" aria-label={u.dark ? t('Switch to light theme') : t('Switch to dark theme')} title={t('Switch theme')} onClick={toggleTheme}>
              <Icon name={u.dark ? 'sun' : 'moon'} />
            </button>
            <button type="button" class="icon-btn" aria-label={t('Say what you’re doing')} title={t('Say what you’re doing')} onClick={() => openVoice()}>
              <Icon name="mic" />
            </button>
            <button type="button" class="icon-btn" aria-label={t('My day, activities and data')} title={t('My day, activities and data')} onClick={() => ui.openMyDay('activities')}>
              <Icon name="clock" />
            </button>
            <button type="button" class="icon-btn" aria-label={t('Categories and fields')} title={t('Categories and fields')} onClick={() => ui.openCategories(s.running()?.categoryId ?? 'new')}>
              <Icon name="tune" />
            </button>
            <button type="button" class="icon-btn hide-sm" aria-label={t('Keyboard shortcuts')} title={t('Keyboard shortcuts (?)')} onClick={() => ui.set({ shortcuts: true })}>
              <Icon name="keyboard" />
            </button>
          </div>
        </header>

        {running && u.view !== 'today' && <MiniTimer />}
        </div>

        <main id="main" class="main" tabIndex={-1}>
          <AwayBanner />
          <SampleBanner />
          {u.view === 'today' ? <Today /> : u.view === 'plan' ? <Plan /> : u.view === 'projects' ? <Projects /> : u.view === 'log' ? <Log /> : <Insights />}
        </main>

        <nav class="tabbar" aria-label={t('Sections')}>
          {MOBILE_NAV.slice(0, 2).map((n) => (
            <button key={n.view} type="button" class="tab" aria-current={u.view === n.view ? 'page' : undefined} onClick={() => ui.set({ view: n.view })}>
              <Icon name={n.icon} size={20} />
              <span>{t(n.label)}</span>
            </button>
          ))}
          <button type="button" class="tab fab" onClick={() => ui.set({ palette: true })} aria-label={t('Capture or search')}>
            <Icon name="plus" size={22} />
          </button>
          {MOBILE_NAV.slice(2).map((n) => (
            <button key={n.view} type="button" class="tab" aria-current={u.view === n.view ? 'page' : undefined} onClick={() => ui.set({ view: n.view })}>
              <Icon name={n.icon} size={20} />
              <span>{t(n.label)}</span>
            </button>
          ))}
        </nav>
      </div>

      {u.focus && running && <FocusMode />}
      <Palette />
      <EntrySheet />
      <ReconstructDialog />
      <MyDayDialog />
      <VoiceCard />
      <CategoryManager />
      <GoalEditor />
      <TaskEditor />
      <ProjectEditor />
      <ShortcutsDialog />
      <ToastHost />
    </>
  );
}

/** Remounts the whole app when the language changes, so every label and remembered sentence is rebuilt in the new language. */
export function App() {
  const lang = useLang();
  return <AppInner key={lang} />;
}
