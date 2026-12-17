// src\main.tsx
import './polyfills';
import './forms';
import { render } from 'preact';
import { store } from './app';
import { detectAway } from './core/away';
import { lastSeen, noteSeen, startPersistence } from './core/persist';
import { App } from './ui/App';
import { initTheme } from './ui/theme';
import { ui } from './ui/ui-state';

initTheme();

const persistence = startPersistence(store);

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
