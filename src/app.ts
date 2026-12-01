// src\app.ts
import { Store, emptySnapshot } from './core/state';

/** The one data store for the page. Persistence attaches to it in main.tsx. */
export const store = new Store(emptySnapshot(Date.now()));
