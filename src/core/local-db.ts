// src\core\local-db.ts
import type { Snapshot } from './types';

const DB_NAME = 'tempo-local';
const DB_VERSION = 1;

const STORE_KV = 'kv';
const STORE_OUTBOX = 'outbox';

export interface OutboxChange {
  key: string;
  type: 'entry' | 'category' | 'goal' | 'reflection' | 'task' | 'project' | 'preferences';
  id: string;
  baseVersion: number;
  payload: Record<string, unknown>;
  deleted?: boolean;
  queuedAt: number;
}

interface KVRecord<T = unknown> {
  key: string;
  value: T;
}

let databasePromise: Promise<IDBDatabase> | null = null;

function snapshotKey(owner?: string): string {
  return owner ? `snapshot:${owner}` : 'snapshot';
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        databasePromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      databasePromise = null;
      reject(request.error ?? new Error('Could not open Tempo database.'));
    };

    request.onblocked = () => {
      databasePromise = null;
      reject(new Error('Tempo database upgrade is blocked by another tab.'));
    };
  });

  return databasePromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
  });
}

export async function loadSnapshot(owner?: string): Promise<Snapshot | null> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_KV, 'readonly');
  const done = transactionDone(transaction);

  const record = await requestResult(
    transaction.objectStore(STORE_KV).get(snapshotKey(owner)) as IDBRequest<
      KVRecord<Snapshot> | undefined
    >
  );

  await done;
  return record?.value ?? null;
}

export async function saveSnapshot(
  snapshot: Snapshot,
  owner?: string
): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_KV, 'readwrite');

  transaction.objectStore(STORE_KV).put({
    key: snapshotKey(owner),
    value: snapshot,
  } satisfies KVRecord<Snapshot>);

  await transactionDone(transaction);
}

export async function getLocalValue<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_KV, 'readonly');
  const done = transactionDone(transaction);

  const record = await requestResult(
    transaction.objectStore(STORE_KV).get(key) as IDBRequest<
      KVRecord<T> | undefined
    >
  );

  await done;
  return record?.value ?? null;
}

export async function setLocalValue<T>(
  key: string,
  value: T
): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_KV, 'readwrite');

  transaction.objectStore(STORE_KV).put({ key, value } satisfies KVRecord<T>);

  await transactionDone(transaction);
}

export async function loadOutbox(): Promise<OutboxChange[]> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_OUTBOX, 'readonly');
  const done = transactionDone(transaction);

  const records = await requestResult(
    transaction.objectStore(STORE_OUTBOX).getAll() as IDBRequest<
      OutboxChange[]
    >
  );

  await done;
  return records;
}

export async function saveOutboxChange(
  change: OutboxChange
): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_OUTBOX, 'readwrite');

  transaction.objectStore(STORE_OUTBOX).put(change);

  await transactionDone(transaction);
}

export async function removeOutboxChange(key: string): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_OUTBOX, 'readwrite');

  transaction.objectStore(STORE_OUTBOX).delete(key);

  await transactionDone(transaction);
}

export async function clearOutbox(): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_OUTBOX, 'readwrite');

  transaction.objectStore(STORE_OUTBOX).clear();

  await transactionDone(transaction);
}
