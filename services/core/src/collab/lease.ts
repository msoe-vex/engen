import { randomUUID } from "node:crypto";
import type { CoreDocumentStore } from "../db/documentStore.js";

export const COLLAB_LEASE_PATH = "system/collab-lease";
const COLLAB_LEASE_MS = 30_000;

export async function acquireCollabLease(store: CoreDocumentStore, ownerId: string) {
  return store.runTransaction(async (tx) => {
    const now = Date.now();
    const current = await tx.get(COLLAB_LEASE_PATH);
    const active = typeof current?.expiresAt === "number" && current.expiresAt > now;
    if (active && current?.ownerId !== ownerId) return null;
    const token = active && typeof current?.token === "string" ? current.token : randomUUID();
    tx.set(COLLAB_LEASE_PATH, { ownerId, token, expiresAt: now + COLLAB_LEASE_MS });
    return { token, validForMs: COLLAB_LEASE_MS };
  });
}
