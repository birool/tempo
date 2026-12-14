
import type {
  Category,
  Entry,
  Goal,
  Prefs,
  Reflection,
  Project,
  Snapshot,
  Task,
} from './types';

import { DEFAULT_PREFS, seedCategories } from './schema';
import { Store, emptySnapshot } from './state';
import { convertLegacy } from './legacy';

import {
  loadSnapshot,
  saveSnapshot,
  getLocalValue,
  setLocalValue,
} from './local-db';

const SEEN_KEY = 'tempo2.seen';
const LEGACY_CACHE_KEY = 'tempo2.v1';

const SYNC_INTERVAL = 30_000;
const SYNC_DEBOUNCE = 1_500;
const CONFLICT_RETRY = 3_000;

type EntityType =
  | 'entry'
  | 'category'
  | 'goal'
  | 'reflection'
  | 'task'
  | 'project'
  | 'preferences';

interface LocalCache {
  owner: string | null;
  snapshot: Snapshot;
}

interface AuthUser {
  id: string;
  email: string;
  name?: string | null;
}

interface AuthResponse {
  authenticated: boolean;
  user?: AuthUser;
}

interface RemoteChange {
  type: EntityType;
  id: string;
  version: number;
  updatedAt: number;
  deleted: boolean;
  payload: Record<string, unknown>;
}

interface PullResponse {
  changes: RemoteChange[];
  cursor: number;
  hasMore: boolean;
}

interface PushResponse {
  accepted: Array<{
    type: EntityType;
    id: string;
    version: number;
    updatedAt: number;
  }>;
  conflicts: Array<{
    type: EntityType;
    id: string;
    currentVersion: number;
  }>;
}

type VersionMap = Record<string, number>;

function entityKey(type: EntityType, id: string): string {
  return `${type}:${id}`;
}

function withSeeds(snapshot: Snapshot, now: number): Snapshot {
  return {
    entries: snapshot.entries ?? {},
    categories: {
      ...seedCategories(now),
      ...snapshot.categories,
    },
    prefs: {
      ...DEFAULT_PREFS,
      ...(snapshot.prefs ?? {}),
    },
    goals: snapshot.goals ?? {},
    reflections: snapshot.reflections ?? {},
    tasks: snapshot.tasks ?? {},
    projects: snapshot.projects ?? {},
  };
}

function readLegacyCache(): LocalCache | null {
  try {
    const raw = localStorage.getItem(LEGACY_CACHE_KEY);
    if (!raw) return null;

    const cache = JSON.parse(raw) as LocalCache;

    if (!cache?.snapshot?.entries) return null;

    return cache;
  } catch {
    return null;
  }
}

function readFirstPrototype(now: number): Snapshot | null {
  try {
    const raw = localStorage.getItem('tempo.v1');
    if (!raw) return null;

    const data = JSON.parse(raw) as {
      entries?: unknown[];
      active?: unknown;
    };

    const base = emptySnapshot(now);

    const converted = convertLegacy(
      Array.isArray(data.entries) ? data.entries : [],
      data.active ?? null,
      base.categories,
    );

    if (!converted.entries.length) return null;

    for (const entry of converted.entries) {
      base.entries[entry.id] = entry;
    }

    for (const category of converted.categories) {
      base.categories[category.id] = category;
    }

    return base;
  } catch {
    return null;
  }
}

export function noteSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    // Ignore unavailable localStorage.
  }
}

export function lastSeen(): number | null {
  try {
    const value = Number(localStorage.getItem(SEEN_KEY));
    return value > 0 ? value : null;
  } catch {
    return null;
  }
}

export interface Persistence {
  flushNow(): void;
}

async function getAuthenticatedUser(): Promise<AuthUser | null> {
  const response = await fetch('/api/me', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });

  if (response.status === 401) return null;

  if (!response.ok) {
    throw new Error(
      `Authentication check failed (${response.status}).`,
    );
  }

  const result = (await response.json()) as AuthResponse;

  if (
    !result.authenticated ||
    !result.user ||
    typeof result.user.id !== 'string'
  ) {
    return null;
  }

  return result.user;
}

async function loadInitialSnapshot(
  owner: string | null,
  now: number,
  email?: string,
): Promise<Snapshot> {
  if (owner) {
    const accountSnapshot = await loadSnapshot(owner);

    if (accountSnapshot) {
      return withSeeds(accountSnapshot, now);
    }

    const claimedOwner =
      await getLocalValue<string>('claimed-owner');

    // Never allow a different account to claim existing local data.
    if (claimedOwner && claimedOwner !== owner) {
      return withSeeds(
        (await loadSnapshot('anonymous')) ?? emptySnapshot(now),
        now,
      );
    }

    const oldCache = readLegacyCache();

    const oldCacheMatches =
      !oldCache?.owner ||
      oldCache.owner === owner ||
      (!!email && oldCache.owner === email);

    let snapshot: Snapshot | null = null;

    if (oldCache && oldCacheMatches) {
      snapshot = oldCache.snapshot;
    } else if (!oldCache) {
      // Migrate the original unscoped IndexedDB snapshot.
      snapshot = await loadSnapshot();
    }

    if (!snapshot && !oldCache) {
      snapshot = readFirstPrototype(now);
    }

    snapshot = withSeeds(snapshot ?? emptySnapshot(now), now);

    await saveSnapshot(snapshot, owner);
    await setLocalValue('claimed-owner', owner);

    return snapshot;
  }

  // After the original workspace has been claimed, logged-out
  // usage receives its own anonymous workspace.
  const claimedOwner =
    await getLocalValue<string>('claimed-owner');

  if (claimedOwner) {
    return withSeeds(
      (await loadSnapshot('anonymous')) ?? emptySnapshot(now),
      now,
    );
  }

  // Before the first account claims the original workspace,
  // preserve the existing unscoped local data.
  let snapshot = await loadSnapshot();

  if (!snapshot) {
    const oldCache = readLegacyCache();

    snapshot =
      oldCache?.snapshot ??
      readFirstPrototype(now) ??
      emptySnapshot(now);
  }

  snapshot = withSeeds(snapshot, now);
  await saveSnapshot(snapshot);

  return snapshot;
}

function recordUpdatedAt(
  record: { updatedAt?: number } | undefined,
): number {
  return typeof record?.updatedAt === 'number'
    ? record.updatedAt
    : 0;
}

function applyRemoteChange(
  snapshot: Snapshot,
  change: RemoteChange,
): boolean {
  const remoteRecord = {
    ...change.payload,
    updatedAt: change.updatedAt,
    ...(change.deleted ? { deleted: true } : {}),
  };

  switch (change.type) {
    case 'entry': {
      const remote = remoteRecord as unknown as Entry;
      const local = snapshot.entries[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.entries = {
          ...snapshot.entries,
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'category': {
      const remote = remoteRecord as unknown as Category;
      const local = snapshot.categories[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.categories = {
          ...snapshot.categories,
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'goal': {
      const remote = remoteRecord as unknown as Goal;
      const local = snapshot.goals[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.goals = {
          ...snapshot.goals,
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'reflection': {
      const remote = remoteRecord as unknown as Reflection;
      const local = snapshot.reflections[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.reflections = {
          ...snapshot.reflections,
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'task': {
      const remote = remoteRecord as unknown as Task;
      const local = snapshot.tasks?.[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.tasks = {
          ...(snapshot.tasks ?? {}),
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'project': {
      const remote = remoteRecord as unknown as Project;
      const local = snapshot.projects?.[change.id];

      if (!local || change.updatedAt > local.updatedAt) {
        snapshot.projects = {
          ...(snapshot.projects ?? {}),
          [change.id]: remote,
        };
        return true;
      }

      return false;
    }

    case 'preferences': {
      const remote = remoteRecord as unknown as Prefs;

      if (change.updatedAt > snapshot.prefs.updatedAt) {
        snapshot.prefs = remote;
        return true;
      }

      return false;
    }
  }
}

function collectLocalChanges(
  snapshot: Snapshot,
  versions: VersionMap,
  pushedAt: VersionMap,
): Array<{
  type: EntityType;
  id: string;
  baseVersion: number;
  payload: Record<string, unknown>;
  deleted?: boolean;
}> {
  const changes: Array<{
    type: EntityType;
    id: string;
    baseVersion: number;
    payload: Record<string, unknown>;
    deleted?: boolean;
  }> = [];

  function add(
    type: EntityType,
    id: string,
    record: Record<string, unknown>,
    deleted = false,
  ): void {
    const key = entityKey(type, id);
    const updatedAt = recordUpdatedAt(
      record as { updatedAt?: number },
    );

    if (
      pushedAt[key] !== undefined &&
      updatedAt <= pushedAt[key]
    ) {
      return;
    }

    changes.push({
      type,
      id,
      baseVersion: versions[key] ?? 0,
      payload: record,
      ...(deleted ? { deleted: true } : {}),
    });
  }

  for (const [id, entry] of Object.entries(snapshot.entries)) {
    add(
      'entry',
      id,
      entry as unknown as Record<string, unknown>,
      !!entry.deleted,
    );
  }

  for (const [id, category] of Object.entries(snapshot.categories)) {
    add(
      'category',
      id,
      category as unknown as Record<string, unknown>,
      !!category.deleted,
    );
  }

  for (const [id, goal] of Object.entries(snapshot.goals)) {
    add(
      'goal',
      id,
      goal as unknown as Record<string, unknown>,
      !!goal.deleted,
    );
  }

  for (const [week, reflection] of Object.entries(snapshot.reflections)) {
    add(
      'reflection',
      week,
      reflection as unknown as Record<string, unknown>,
    );
  }

  for (const [id, task] of Object.entries(snapshot.tasks ?? {})) {
    add(
      'task',
      id,
      task as unknown as Record<string, unknown>,
      !!task.deleted,
    );
  }

  for (const [id, project] of Object.entries(snapshot.projects ?? {})) {
    add(
      'project',
      id,
      project as unknown as Record<string, unknown>,
      !!project.deleted,
    );
  }

  add(
    'preferences',
    'preferences',
    snapshot.prefs as unknown as Record<string, unknown>,
  );

  return changes;
}

export function startPersistence(store: Store): Persistence {
  let activeOwner: string | null = null;

  // The storage owner can be an account ID, "anonymous",
  // or undefined for the original unclaimed workspace.
  let storageOwner: string | undefined;

  let initialized = false;
  let syncing = false;

  let localTimer = 0;
  let syncTimer = 0;

  let writeChain: Promise<void> = Promise.resolve();

  function queueSave(): void {
    const owner = storageOwner;

    writeChain = writeChain
      .then(() => saveSnapshot(store.snap, owner))
      .catch((error) => {
        console.error('Tempo local persistence failed:', error);
        store.setSync('error');
      });
  }

  function saveSoon(): void {
    window.clearTimeout(localTimer);

    localTimer = window.setTimeout(() => {
      queueSave();
    }, 150);

    if (initialized && activeOwner) {
      window.clearTimeout(syncTimer);

      syncTimer = window.setTimeout(() => {
        void syncNow();
      }, SYNC_DEBOUNCE);
    }
  }

  async function syncNow(): Promise<void> {
    if (
      !initialized ||
      !activeOwner ||
      syncing ||
      !navigator.onLine
    ) {
      return;
    }

    syncing = true;
    store.setSync('connecting');

    try {
      const owner = activeOwner;

      // Confirm that the current session still belongs to the
      // account whose local workspace is currently loaded.
      const user = await getAuthenticatedUser();

      if (!user || user.id !== owner) {
        store.setSync('local');
        return;
      }

      const versionsKey = `sync:${owner}:versions`;
      const pushedKey = `sync:${owner}:pushed`;
      const cursorKey = `sync:${owner}:cursor`;

      const versions =
        (await getLocalValue<VersionMap>(versionsKey)) ?? {};

      const pushedAt =
        (await getLocalValue<VersionMap>(pushedKey)) ?? {};

      let cursor =
        (await getLocalValue<number>(cursorKey)) ?? 0;

      let snapshot = store.snap;
      let remoteChanged = false;

      // Pull every available page of remote changes.
      let hasMore = true;

      while (hasMore) {
        const response = await fetch(
          `/api/sync/pull?cursor=${encodeURIComponent(String(cursor))}`,
          {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          },
        );

        if (!response.ok) {
          throw new Error(
            `Sync pull failed (${response.status}).`,
          );
        }

        const result = (await response.json()) as PullResponse;

        for (const change of result.changes ?? []) {
          const key = entityKey(change.type, change.id);

          versions[key] = change.version;

          const current = (() => {
            switch (change.type) {
              case 'entry':
                return snapshot.entries[change.id];

              case 'category':
                return snapshot.categories[change.id];

              case 'goal':
                return snapshot.goals[change.id];

              case 'reflection':
                return snapshot.reflections[change.id];

              case 'task':
                return snapshot.tasks?.[change.id];

              case 'project':
                return snapshot.projects?.[change.id];

              case 'preferences':
                return snapshot.prefs;
            }
          })();

          const currentUpdatedAt = recordUpdatedAt(current);

          if (change.updatedAt >= currentUpdatedAt) {
            const applied = applyRemoteChange(snapshot, change);
            remoteChanged ||= applied;

            pushedAt[key] = Math.max(
              pushedAt[key] ?? 0,
              change.updatedAt,
            );
          }
        }

        cursor = result.cursor;
        hasMore = result.hasMore;

        await setLocalValue(cursorKey, cursor);
        await setLocalValue(versionsKey, versions);
        await setLocalValue(pushedKey, pushedAt);
      }

      if (remoteChanged) {
        store.hydrate(snapshot);
        queueSave();
      }

      // Push local records newer than their last successful sync.
      const pending = collectLocalChanges(
        snapshot,
        versions,
        pushedAt,
      );

      let hadConflicts = false;

      for (let offset = 0; offset < pending.length; offset += 100) {
        const batch = pending.slice(offset, offset + 100);

        if (!batch.length) continue;

        store.setSync('saving');

        const response = await fetch('/api/sync/push', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ changes: batch }),
        });

        if (!response.ok) {
          throw new Error(
            `Sync push failed (${response.status}).`,
          );
        }

        const result = (await response.json()) as PushResponse;

        for (const accepted of result.accepted ?? []) {
          const key = entityKey(
            accepted.type,
            accepted.id,
          );

          versions[key] = accepted.version;

          const record = (() => {
            switch (accepted.type) {
              case 'entry':
                return snapshot.entries[accepted.id];

              case 'category':
                return snapshot.categories[accepted.id];

              case 'goal':
                return snapshot.goals[accepted.id];

              case 'reflection':
                return snapshot.reflections[accepted.id];

              case 'task':
                return snapshot.tasks?.[accepted.id];

              case 'project':
                return snapshot.projects?.[accepted.id];

              case 'preferences':
                return snapshot.prefs;
            }
          })();

          if (record) {
            pushedAt[key] = recordUpdatedAt(record);
          }
        }

        for (const conflict of result.conflicts ?? []) {
          const key = entityKey(
            conflict.type,
            conflict.id,
          );

          versions[key] = conflict.currentVersion;
          hadConflicts = true;
        }

        await setLocalValue(versionsKey, versions);
        await setLocalValue(pushedKey, pushedAt);
      }

      if (hadConflicts) {
        // Fetch the conflicting server records from the beginning
        // on the next sync, then resolve them by updatedAt.
        cursor = 0;
        await setLocalValue(cursorKey, cursor);
      }

      await writeChain;

      store.setSync('synced');

      if (hadConflicts) {
        window.clearTimeout(syncTimer);

        syncTimer = window.setTimeout(() => {
          void syncNow();
        }, CONFLICT_RETRY);
      }
    } catch (error) {
      console.error('Tempo cloud sync failed:', error);
      store.setSync('error');
    } finally {
      syncing = false;
    }
  }

  store.onDirty = saveSoon;

  // Load the correct local workspace before starting cloud sync.
  void (async () => {
    const now = Date.now();

    try {
      let user: AuthUser | null = null;
      let authUnavailable = false;

      try {
        user = await getAuthenticatedUser();
      } catch {
        authUnavailable = true;
      }

      if (authUnavailable) {
        // Keep the last account's local workspace available offline.
        activeOwner =
          (await getLocalValue<string>('last-owner')) ?? null;

        if (activeOwner) {
          storageOwner = activeOwner;
        } else {
          const claimedOwner =
            await getLocalValue<string>('claimed-owner');

          storageOwner = claimedOwner ? 'anonymous' : undefined;
        }

        const offlineSnapshot = await loadInitialSnapshot(
          activeOwner,
          now,
        );

        store.hydrate(offlineSnapshot);
        initialized = true;
        store.setSync('local');

        window.setInterval(() => {
          void syncNow();
        }, SYNC_INTERVAL);

        return;
      }

      activeOwner = user?.id ?? null;

      if (activeOwner) {
        storageOwner = activeOwner;

        await setLocalValue('last-owner', activeOwner);
      } else {
        const claimedOwner =
          await getLocalValue<string>('claimed-owner');

        storageOwner = claimedOwner ? 'anonymous' : undefined;
      }

      const snapshot = await loadInitialSnapshot(
        activeOwner,
        now,
        user?.email,
      );

      store.hydrate(snapshot);
      initialized = true;

      if (activeOwner) {
        store.setSync('connecting');
        void syncNow();
      } else {
        store.setSync('local');
      }

      window.setInterval(() => {
        void syncNow();
      }, SYNC_INTERVAL);
    } catch (error) {
      console.error(
        'Tempo persistence initialization failed:',
        error,
      );

      // Never expose the unscoped legacy workspace as another
      // account's data if account initialization fails.
      if (activeOwner) {
        storageOwner = activeOwner;

        const accountSnapshot =
          await loadSnapshot(activeOwner).catch(() => null);

        store.hydrate(
          withSeeds(
            accountSnapshot ?? emptySnapshot(now),
            now,
          ),
        );
      } else {
        store.hydrate(
          withSeeds(
            emptySnapshot(now),
            now,
          ),
        );
      }

      initialized = true;
      store.setSync('error');
    }
  })();

  window.addEventListener('online', () => {
    void syncNow();
  });

  return {
    flushNow(): void {
      window.clearTimeout(localTimer);
      window.clearTimeout(syncTimer);

      queueSave();
      noteSeen();

      void writeChain.then(() => syncNow());
    },
  };
}
