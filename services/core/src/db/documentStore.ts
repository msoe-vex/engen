import type {
  DocumentData,
  DocumentWhereOp,
  DocumentWhere,
  DocumentQueryOpts,
  DocumentBatchOp,
  DocumentStore,
} from "@engineering-notebook/shared";

export type {
  DocumentData,
  DocumentWhereOp,
  DocumentWhere,
  DocumentQueryOpts,
  DocumentBatchOp,
  DocumentStore,
};

import type { Query, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getFirestore } from "./firestore.js";

const FIRESTORE_BATCH_LIMIT = 450;

export interface DocumentTransaction {
  get(path: string): Promise<DocumentData | null>;
  set(path: string, data: DocumentData, opts?: { merge?: boolean }): void;
  delete(path: string): void;
}

export interface CoreDocumentStore extends DocumentStore {
  /** Atomic read/write operation. The callback can run more than once. */
  runTransaction<T>(callback: (transaction: DocumentTransaction) => Promise<T>): Promise<T>;
}

export class FirestoreDocumentStore implements CoreDocumentStore {
  async runTransaction<T>(callback: (transaction: DocumentTransaction) => Promise<T>): Promise<T> {
    const db = getFirestore();
    return db.runTransaction((tx) => callback({
      async get(path) {
        const snapshot = await tx.get(db.doc(path));
        return snapshot.exists ? { id: snapshot.id, ...(snapshot.data() as DocumentData) } : null;
      },
      set(path, data, opts) {
        const { id: _id, ...rest } = data;
        tx.set(db.doc(path), rest, { merge: opts?.merge ?? false });
      },
      delete(path) { tx.delete(db.doc(path)); },
    }));
  }
  async count(collectionPath: string, opts?: { where?: DocumentWhere[] }): Promise<number> {
    let ref: Query = getFirestore().collection(collectionPath);
    for (const clause of opts?.where ?? []) {
      ref = ref.where(clause.field, clause.op, clause.value);
    }
    const snap = await ref.count().get();
    return snap.data().count;
  }
  async get(path: string): Promise<DocumentData | null> {
    const snap = await getFirestore().doc(path).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...(snap.data() as DocumentData) };
  }

  async set(path: string, data: DocumentData, opts?: { merge?: boolean }): Promise<void> {
    const { id: _id, ...rest } = data;
    await getFirestore().doc(path).set(rest, { merge: opts?.merge ?? false });
  }

  async update(path: string, data: DocumentData): Promise<void> {
    const { id: _id, ...rest } = data;
    await getFirestore().doc(path).update(rest);
  }

  async delete(path: string): Promise<void> {
    await getFirestore().doc(path).delete();
  }

  async query(collectionPath: string, opts?: DocumentQueryOpts): Promise<DocumentData[]> {
    let ref: Query = getFirestore().collection(collectionPath);
    for (const clause of opts?.where ?? []) {
      ref = ref.where(clause.field, clause.op, clause.value);
    }
    if (opts?.orderBy) {
      ref = ref.orderBy(opts.orderBy.field, opts.orderBy.direction ?? "asc");
    }
    if (opts?.startAfter !== undefined) {
      ref = ref.startAfter(opts.startAfter);
    }
    if (opts?.select && opts.select.length > 0) {
      ref = ref.select(...opts.select);
    }
    if (opts?.limit != null) {
      ref = ref.limit(opts.limit);
    }
    const snap = await ref.get();
    return snap.docs.map((d: QueryDocumentSnapshot) => ({ id: d.id, ...(d.data() as DocumentData) }));
  }

  async batch(ops: DocumentBatchOp[]): Promise<void> {
    if (ops.length === 0) return;
    const db = getFirestore();
    for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
      const chunk = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = db.batch();
      for (const op of chunk) {
        const ref = db.doc(op.path);
        if (op.op === "delete") {
          batch.delete(ref);
        } else if (op.op === "set") {
          const { id: _id, ...rest } = op.data;
          batch.set(ref, rest, { merge: op.merge ?? false });
        } else {
          const { id: _id, ...rest } = op.data;
          batch.update(ref, rest);
        }
      }
      await batch.commit();
    }
  }
}

let store: CoreDocumentStore | null = null;

export function getDocumentStore(): CoreDocumentStore {
  if (!store) store = new FirestoreDocumentStore();
  return store;
}

export function setDocumentStore(customStore: CoreDocumentStore | null): void {
  store = customStore;
}
