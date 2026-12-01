import { useEffect, useState } from 'preact/hooks';
import { store } from '../app';
import type { Store } from '../core/state';
import { ui, type UiState } from './ui-state';

/** Re-render when stored data changes. Returns the store so components read through its query methods. */
export function useData(): Store {
  const [, force] = useState(0);
  const seen = store.getVersion();
  useEffect(() => {
    if (store.getVersion() !== seen) force((n) => n + 1);
    return store.subscribe(() => force((n) => n + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return store;
}

export function useUi(): UiState {
  const [, force] = useState(0);
  useEffect(() => ui.subscribe(() => force((n) => n + 1)), []);
  return ui.state;
}

/** The current time, refreshed every `ms` and whenever the tab becomes visible again. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, ms);
    const vis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('focus', tick);
    };
  }, [ms]);
  return now;
}
