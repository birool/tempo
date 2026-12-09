// src\core\persist.ts
import type { Category, Entry, Goal, Prefs, Reflection, Snapshot } from './types';
import { DEFAULT_PREFS, seedCategories } from './schema';
import { Store, emptySnapshot, mergeSnapshots } from './state';
import { DAY, weekKey } from './time';
import { convertLegacy } from './legacy';

/**
 * Local-first persistence. Every change is written to this device immediately,
 * so the app works offline and survives refreshes. When the cloud store is
 * available, the same data is merged (last write wins per item) and pushed in
 * small per-week documents. Cloud writes only start after the first cloud read
 * has been merged, so an unloaded cloud can never be overwritten.
 */

const LOCAL_KEY = 'tempo2.v1';
const SEEN_KEY = 'tempo2.seen';
const TOMBSTONE_TTL = 30 * DAY;

interface LocalCache {
  owner: string | null;
  snapshot: Snapshot;
}

/* ---------- minimal typings for the viewer-provided capabilities ---------- */

interface DocSnap { id: string; data(): Record<string, unknown> | undefined }
interface QuerySnap { docs: DocSnap[] }
interface DocRef { set(d: Record<string, unknown>): Promise<void>; delete(): Promise<void> }
interface Db {
  doc(path: string): DocRef;
  collection(path: string): { onSnapshot(next: (s: QuerySnap) => void, error?: (e: unknown) => void): () => void };
}
interface UserCap { id(): Promise<string | null> }
interface Claude { use(name: string): Promise<unknown> }

/* ---------- local ---------- */

function readLocal(): LocalCache | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as LocalCache;
    if (!c || !c.snapshot || !c.snapshot.entries) return null;
    return c;
  } catch {
    return null;
  }
}

function writeLocal(owner: string | null, snapshot: Snapshot): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ owner, snapshot } satisfies LocalCache));
  } catch {
    /* storage unavailable or full: the app keeps working in memory */
  }
}

/** Seeds fill in any default category the stored snapshot does not have yet. */
function withSeeds(s: Snapshot, now: number): Snapshot {
  const categories = { ...seedCategories(now), ...s.categories };
  return { entries: s.entries ?? {}, categories, prefs: { ...DEFAULT_PREFS, ...(s.prefs ?? {}) }, goals: s.goals ?? {}, reflections: s.reflections ?? {}, tasks: {}, projects: {} };
}

/** Data saved on this device by the first Tempo prototype, converted once into the current model. */
function legacyLocalSnapshot(now: number): Snapshot | null {
  try {
    const raw = localStorage.getItem('tempo.v1');
    if (!raw) return null;
    const d = JSON.parse(raw) as { entries?: unknown[]; active?: unknown };
    const base = emptySnapshot(now);
    const conv = convertLegacy(Array.isArray(d.entries) ? d.entries : [], d.active ?? null, base.categories);
    if (!conv.entries.length) return null;
    for (const e of conv.entries) base.entries[e.id] = e;
    for (const c of conv.categories) base.categories[c.id] = c;
    return base;
  } catch {
    return null;
  }
}

export function noteSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}
export function lastSeen(): number | null {
  try {
    const v = Number(localStorage.getItem(SEEN_KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

/* ---------- start ---------- */

export interface Persistence {
  flushNow(): void;
}

export function startPersistence(store: Store, claude: Claude | undefined): Persistence {
  const now = Date.now();
  const cached = readLocal();
  let owner: string | null = cached?.owner ?? null;
  store.hydrate(withSeeds(cached?.snapshot ?? legacyLocalSnapshot(now) ?? emptySnapshot(now), now));
  // Set once the first prototype's cloud documents have been converted (stored in the meta document).
  let legacyFlag = false;

  let localTimer = 0;
  const saveLocalSoon = () => {
    clearTimeout(localTimer);
    localTimer = window.setTimeout(() => writeLocal(owner, store.snap), 150);
  };

  let cloud: { db: Db; base: string; ready: boolean } | null = null;
  let cloudTimer = 0;
  let inFlight = 0;
  let chain: Promise<void> = Promise.resolve();

  const flushCloud = () => {
    if (!cloud || !cloud.ready || !store.hasDirty()) return;
    const d = store.takeDirty();
    const c = cloud;
    inFlight++;
    store.setSync('saving');
    chain = chain
      .then(async () => {
        const nowTs = Date.now();
        for (const wk of d.weeks) {
          const items = Object.values(store.snap.entries).filter((e) => weekKey(e.start) === wk && !(e.deleted && nowTs - e.updatedAt > TOMBSTONE_TTL));
          const ref = c.db.doc(`${c.base}/w-${wk}`);
          if (items.length) await ref.set({ items });
          else await ref.delete();
        }
        if (d.categories || d.prefs) {
          await c.db.doc(`${c.base}/meta`).set({
            categories: Object.values(store.snap.categories).filter((x) => x.updatedAt > 0 || x.deleted),
            prefs: store.snap.prefs,
            goals: Object.values(store.snap.goals).filter((g) => !(g.deleted && nowTs - g.updatedAt > TOMBSTONE_TTL)),
            reflections: Object.values(store.snap.reflections),
            legacyMigrated: legacyFlag,
          });
        }
      })
      .then(() => {
        inFlight--;
        store.setSync(store.hasDirty() || inFlight > 0 ? 'saving' : 'synced');
      })
      .catch(() => {
        inFlight--;
        store.restoreDirty(d);
        store.setSync('error');
        window.setTimeout(flushCloud, 15_000);
      });
  };
  const flushCloudSoon = () => {
    clearTimeout(cloudTimer);
    cloudTimer = window.setTimeout(flushCloud, 400);
  };

  store.onDirty = () => {
    saveLocalSoon();
    flushCloudSoon();
  };

  const parseRemote = (docs: DocSnap[]): { snap: Partial<Snapshot>; converted: boolean } => {
    const entries: Record<string, Entry> = {};
    let categories: Record<string, Category> | undefined;
    let prefs: Prefs | undefined;
    let goals: Record<string, Goal> | undefined;
    let reflections: Record<string, Reflection> | undefined;
    const legacyRows: unknown[] = [];
    let legacyActive: unknown = null;
    for (const doc of docs) {
      const data = doc.data() ?? {};
      if (doc.id.startsWith('w-') && Array.isArray(data.items)) {
        for (const it of data.items as Entry[]) if (it && typeof it.id === 'string' && typeof it.start === 'number') entries[it.id] = it;
      } else if (doc.id === 'meta') {
        if (Array.isArray(data.categories)) {
          categories = {};
          for (const c of data.categories as Category[]) if (c && typeof c.id === 'string') categories[c.id] = c;
        }
        if (data.prefs && typeof data.prefs === 'object') prefs = data.prefs as Prefs;
        if (Array.isArray(data.goals)) {
          goals = {};
          for (const g of data.goals as Goal[]) if (g && typeof g.id === 'string') goals[g.id] = { ...g, milestones: Array.isArray(g.milestones) ? g.milestones : [], scope: g.scope ?? {} };
        }
        if (Array.isArray(data.reflections)) {
          reflections = {};
          for (const r of data.reflections as Reflection[]) if (r && typeof r.week === 'string') reflections[r.week] = r;
        }
        if (data.legacyMigrated === true) legacyFlag = true;
      } else if (/^log-\d{4}-\d{2}$/.test(doc.id) && Array.isArray(data.entries)) {
        legacyRows.push(...(data.entries as unknown[]));
      } else if (doc.id === 'active') {
        legacyActive = data.active ?? null;
      }
    }
    let converted = false;
    if (!legacyFlag && (legacyRows.length || legacyActive)) {
      const conv = convertLegacy(legacyRows, legacyActive, { ...seedCategories(0), ...(categories ?? {}) });
      for (const e of conv.entries) {
        const cur = entries[e.id];
        if (!cur || e.updatedAt > cur.updatedAt) entries[e.id] = e;
      }
      if (conv.categories.length) {
        categories = { ...(categories ?? {}) };
        for (const c of conv.categories) if (!categories[c.id]) categories[c.id] = c;
      }
      converted = true;
    }
    return { snap: { entries, categories, prefs, goals, reflections }, converted };
  };

  // Detect the cloud store without blocking the first paint.
  void (async () => {
    if (!claude || typeof claude.use !== 'function') return;
    store.setSync('connecting');
    try {
      const [userCap, db] = (await Promise.all([claude.use('user'), claude.use('db')])) as [UserCap | null, Db | null];
      const id = userCap ? await userCap.id() : null;
      if (!db || !id) {
        store.setSync('local');
        return;
      }
      if (owner && owner !== id) {
        // The cached data belongs to another account: never mix it into this one.
        store.hydrate(withSeeds(emptySnapshot(Date.now()), Date.now()));
      }
      owner = id;
      const base = `data/users/${id}`;
      cloud = { db, base, ready: false };
      db.collection(base).onSnapshot(
        (snap) => {
          const { snap: remote, converted } = parseRemote(snap.docs);
          const result = mergeSnapshots(store.snap, remote, Date.now());
          const first = !cloud!.ready;
          cloud!.ready = true;
          if (converted) {
            // Migrated entries are pushed with this merge; record that so they are never converted again.
            legacyFlag = true;
            store.dirty.prefs = true;
          }
          if (first || inFlight === 0) store.applyMerge(result);
          if (first) saveLocalSoon();
          if (!store.hasDirty() && inFlight === 0) store.setSync('synced');
        },
        () => {
          cloud = null;
          store.setSync('error');
        },
      );
    } catch {
      store.setSync('local');
    }
  })();

  return {
    flushNow() {
      clearTimeout(localTimer);
      writeLocal(owner, store.snap);
      noteSeen();
      flushCloud();
    },
  };
}
