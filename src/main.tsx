// src\main.tsx
import './polyfills';
import './forms';
import { render } from 'preact';
import { store } from './app';
import { detectAway } from './core/away';
import { lastSeen, noteSeen, startPersistence, type Persistence } from './core/persist';
import { DEFAULT_PREFS, seedCategories } from './core/schema';
import type { Entry } from './core/types';
import { App } from './ui/App';
import { initTheme } from './ui/theme';
import { ui } from './ui/ui-state';

initTheme();

/**
 * A preview build (see build.mjs) carries a set of entries and shows them without saving or syncing anything, so the
 * page can be opened anywhere without touching real data. The normal build has none and starts persistence as usual.
 */
function startPreview(list: Entry[]): Persistence {
  const now = Date.now();
  store.hydrate({
    entries: Object.fromEntries(list.map((e) => [e.id, e])),
    categories: seedCategories(now),
    prefs: { ...DEFAULT_PREFS, updatedAt: 1 },
    goals: {}, reflections: {}, tasks: {}, projects: {},
  });
  store.setSync('local');
  const note = document.createElement('div');
  note.className = 'preview-ribbon';
  note.textContent = 'Preview with sample entries. Nothing is saved or synced.';
  document.body.appendChild(note);
  return { flushNow() {} };
}

const persistence =  startPersistence(store); // __PREVIEW_ENTRIES__ ? startPreview(__PREVIEW_ENTRIES__ as Entry[]) : startPersistence(store);

/* ---------- first run: a sample day, once ---------- */

let sampleChecked = false;

function maybeLoadSample(): void {
  if (sampleChecked || !store.loaded) return;

  if (store.sync === 'connecting' || store.sync === 'saving') return;

  sampleChecked = true;

  if (Object.keys(store.snap.entries).length === 0) {
    ui.set({ day: store.loadSample(Date.now()) });
  }
}

store.subscribe(maybeLoadSample);
maybeLoadSample();

/* ---------- forgotten timers ---------- */

function checkAway(): void {
  if (!store.loaded || store.away || document.visibilityState !== 'visible') {
    return;
  }

  const warning = detectAway(
    store.running(),
    lastSeen(),
    Date.now(),
    store.snap.prefs.awayMinutes,
  );

  if (warning) store.setAway(warning);
  else noteSeen();
}

checkAway();

window.setInterval(checkAway, 20_000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkAway();
  } else {
    persistence.flushNow();
  }
});

window.addEventListener('focus', checkAway);

window.addEventListener('pagehide', () => {
  persistence.flushNow();
});

/* ---------- go ---------- */

const mount = document.getElementById('app');

if (mount) {
  render(<App />, mount);
}
