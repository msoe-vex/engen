import * as Y from "yjs";
import { parseCollabDocName } from "@engineering-notebook/shared";

/** Local recovery data is scoped to an account and entry; it is not encrypted. */
export type OfflineEntry = {
  accountId: string;
  documentName: string;
  update: Uint8Array;
  /** True until the server confirms durable persistence, not merely WebSocket sync. */
  pending: boolean;
  /** Only a document that completed its initial server sync may open from cache. */
  initialized: boolean;
};

const DATABASE = "engen-offline-entries";
const STORE = "entries";
const GENERATIONS = "generations";
const NOTEBOOKS = "notebooks";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 3);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: ["accountId", "documentName"] });
      if (!request.result.objectStoreNames.contains(GENERATIONS)) request.result.createObjectStore(GENERATIONS);
      if (!request.result.objectStoreNames.contains(NOTEBOOKS)) request.result.createObjectStore(NOTEBOOKS, { keyPath: ["accountId", "orgId", "notebookId"] });
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open local storage"));
    request.onblocked = () => reject(new Error("Local storage is blocked by another tab"));
    request.onsuccess = () => resolve(request.result);
  });
}

function assertIdentity(accountId: string, documentName: string) {
  if (!accountId || !documentName) throw new Error("An account and document are required");
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = operation(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(tx.error ?? request.error ?? new Error("Local storage transaction failed"));
    });
  } finally {
    db.close();
  }
}

export async function saveOfflineEntry(entry: OfflineEntry, generation: number): Promise<void> {
  assertIdentity(entry.accountId, entry.documentName);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, GENERATIONS], "readwrite");
      const store = tx.objectStore(STORE);
      const currentGeneration = tx.objectStore(GENERATIONS).get(entry.accountId);
      let failure: unknown;
      currentGeneration.onsuccess = () => {
        if ((currentGeneration.result ?? 0) !== generation) {
          failure = new Error("Local recovery session ended; sign in again before editing");
          tx.abort();
          return;
        }
        const get = store.get([entry.accountId, entry.documentName]);
        get.onsuccess = () => {
          try {
            const previous = get.result as OfflineEntry | undefined;
            store.put({
              ...entry,
              update: Y.mergeUpdates(previous ? [previous.update, entry.update] : [entry.update]),
              pending: Boolean(previous?.pending || entry.pending),
              initialized: Boolean(previous?.initialized || entry.initialized),
            });
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally {
    db.close();
  }
}

export function readOfflineEntry(accountId: string, documentName: string): Promise<OfflineEntry | undefined> {
  assertIdentity(accountId, documentName);
  return transaction("readonly", (store) => store.get([accountId, documentName]));
}

export async function listOfflineEntries(accountId: string): Promise<OfflineEntry[]> {
  if (!accountId) throw new Error("An account is required");
  const records = await transaction<OfflineEntry[]>("readonly", (store) => store.getAll());
  return records.filter((record) => record.accountId === accountId);
}

export function deleteOfflineEntry(accountId: string, documentName: string): Promise<undefined> {
  assertIdentity(accountId, documentName);
  return transaction("readwrite", (store) => store.delete([accountId, documentName]));
}


/** A writer must retain this generation; sign-out invalidates all existing writers. */
export async function offlineAccountGeneration(accountId: string): Promise<number> {
  if (!accountId) throw new Error("An account is required");
  const db = await openDatabase();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(GENERATIONS, "readonly");
      const request = tx.objectStore(GENERATIONS).get(accountId);
      tx.oncomplete = () => resolve(request.result ?? 0);
      tx.onabort = () => reject(tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally { db.close(); }
}

/** Delete this account's recoveries in one transaction, optionally retaining pending edits. */
export async function clearOfflineEntries(accountId: string, keepPending: boolean): Promise<void> {
  if (!accountId) throw new Error("An account is required");
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, GENERATIONS, NOTEBOOKS], "readwrite");
      const savedEntries = tx.objectStore(STORE).getAll();
      savedEntries.onsuccess = () => {
        const pending = (savedEntries.result as OfflineEntry[]).filter((entry) => entry.accountId === accountId && entry.pending);
        const notebooksToKeep = pending.map((entry) => parseCollabDocName(entry.documentName));
        const keepUnknown = notebooksToKeep.some((entry) => !entry);
        const notebooks = tx.objectStore(NOTEBOOKS).openCursor();
        notebooks.onsuccess = () => {
          const cursor = notebooks.result;
          if (!cursor) return;
          const record = cursor.value as OfflineNotebook;
          const needed = keepPending && (keepUnknown || notebooksToKeep.some((entry) => entry?.orgId === record.orgId && entry.notebookId === record.notebookId));
          if (record.accountId === accountId && !needed) cursor.delete();
          cursor.continue();
        };
      };
      const generations = tx.objectStore(GENERATIONS);
      const current = generations.get(accountId);
      current.onsuccess = () => { generations.put((current.result ?? 0) + 1, accountId); };
      const request = tx.objectStore(STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const entry = cursor.value as OfflineEntry;
        if (entry.accountId === accountId && (!keepPending || !entry.pending)) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally {
    db.close();
  }
}

/** Clear pending only if the exact acknowledged document is still the local record. */
export async function confirmOfflineEntry(accountId: string, documentName: string, generation: number, snapshot: Uint8Array): Promise<boolean> {
  assertIdentity(accountId, documentName);
  const db = await openDatabase();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction([STORE, GENERATIONS], "readwrite");
      const getGeneration = tx.objectStore(GENERATIONS).get(accountId);
      let confirmed = false;
      let failure: unknown;
      getGeneration.onsuccess = () => {
        if ((getGeneration.result ?? 0) !== generation) { failure = new Error("Local recovery session ended"); tx.abort(); return; }
        const store = tx.objectStore(STORE);
        const request = store.get([accountId, documentName]);
        request.onsuccess = () => {
          try {
            const entry = request.result as OfflineEntry | undefined;
            if (!entry) return;
            const document = new Y.Doc();
            try {
              Y.applyUpdate(document, entry.update);
              const local = Y.encodeStateAsUpdate(document);
              if (local.length === snapshot.length && local.every((byte, index) => byte === snapshot[index])) {
                store.put({ ...entry, pending: false });
                confirmed = true;
              }
            } finally { document.destroy(); }
          } catch (error) { failure = error; tx.abort(); }
        };
      };
      tx.oncomplete = () => resolve(confirmed);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally { db.close(); }
}

export type OfflineNotebook = {
  accountId: string;
  orgId: string;
  notebookId: string;
  notebook: unknown;
  entries: unknown;
  orgName?: string;
  orgRole?: string | null;
};

export async function saveOfflineNotebook(record: OfflineNotebook, generation: number): Promise<void> {
  if (!record.accountId || !record.orgId || !record.notebookId) throw new Error("An account and notebook are required");
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([NOTEBOOKS, GENERATIONS], "readwrite");
      const current = tx.objectStore(GENERATIONS).get(record.accountId);
      let failure: unknown;
      current.onsuccess = () => {
        if ((current.result ?? 0) !== generation) { failure = new Error("Local recovery session ended"); tx.abort(); return; }
        tx.objectStore(NOTEBOOKS).put(record);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(failure ?? tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally { db.close(); }
}

export async function readOfflineNotebook(accountId: string, orgId: string, notebookId: string): Promise<OfflineNotebook | undefined> {
  if (!accountId || !orgId || !notebookId) throw new Error("An account and notebook are required");
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTEBOOKS, "readonly");
      const request = tx.objectStore(NOTEBOOKS).get([accountId, orgId, notebookId]);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Local storage transaction failed"));
      tx.onerror = () => reject(tx.error ?? new Error("Local storage transaction failed"));
    });
  } finally { db.close(); }
}
