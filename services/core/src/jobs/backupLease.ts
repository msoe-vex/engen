import { randomUUID } from "node:crypto";
import { jobLockPath, jobPath, type NotebookJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";

const leaseMs = 10 * 60_000;
type Location = { orgId: string; notebookId: string; jobId: string };
type Claimed = { state: "claimed"; leaseId: string } | { state: "busy" | "finished" | "missing" };

/** A duplicate wake never runs concurrently under the same unexpired lease. */
export async function claimBackupExport(where: Location): Promise<Claimed> {
  const store = getDocumentStore();
  const leaseId = randomUUID();
  return store.runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== "backup.export") return { state: "missing" };
    if (["succeeded", "failed", "cancelled"].includes(String(data.status))) return { state: "finished" };
    if (data.status !== "queued" && data.status !== "running") return { state: "missing" };
    if (data.status === "running" && typeof data.leaseExpiresAt === "number" && data.leaseExpiresAt > Date.now()) return { state: "busy" };
    tx.set(key, { status: "running", leaseId, leaseExpiresAt: Date.now() + leaseMs, updatedAt: new Date().toISOString() }, { merge: true });
    return { state: "claimed", leaseId };
  });
}

export async function checkBackupLease(where: Location, leaseId: string): Promise<NotebookJob | null> {
  const data = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (!data || data.type !== "backup.export" || data.status !== "running" || data.leaseId !== leaseId ||
      typeof data.leaseExpiresAt !== "number" || data.leaseExpiresAt <= Date.now()) return null;
  return data as unknown as NotebookJob;
}

export async function renewBackupLease(where: Location, leaseId: string, progress: number, message: string): Promise<boolean> {
  const updated = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== "backup.export" || data.status !== "running" || data.leaseId !== leaseId ||
        typeof data.leaseExpiresAt !== "number" || data.leaseExpiresAt <= Date.now()) return false;
    tx.set(key, { leaseExpiresAt: Date.now() + leaseMs, progress: Math.min(99, Math.max(0, progress)), statusMessage: message, updatedAt: new Date().toISOString() }, { merge: true });
    return true;
  });
  if (updated) publishNotebookEvent(where.orgId, where.notebookId, { type: "job.progress", jobId: where.jobId, jobType: "backup.export", status: message, progress, at: new Date().toISOString() });
  return updated;
}

/** Release a lease after a transient failure so the queued delivery can be retried. */
export async function releaseBackupLease(where: Location, leaseId: string): Promise<boolean> {
  return getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== "backup.export" || data.status !== "running" || data.leaseId !== leaseId) return false;
    tx.set(key, { status: "queued", leaseId: null, leaseExpiresAt: null, statusMessage: "Retrying…", updatedAt: new Date().toISOString() }, { merge: true });
    return true;
  });
}

/** Finish only for the current lease, and release only this job's lock. */
export async function finishBackupExport(where: Location, leaseId: string, outcome: { artifactKey: string; expiresAt: string } | { error: string }): Promise<boolean> {
  const ts = new Date().toISOString();
  const completed = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== "backup.export" || data.status !== "running" || data.leaseId !== leaseId ||
        typeof data.leaseExpiresAt !== "number" || data.leaseExpiresAt <= Date.now()) return false;
    const lockKey = jobLockPath(where.orgId, where.notebookId, "backup.export", String(data.resourceKey));
    const lock = await tx.get(lockKey);
    const ok = "artifactKey" in outcome;
    tx.set(key, ok ? {
      status: "succeeded", progress: 100, statusMessage: "Done", result: { expiresAt: outcome.expiresAt },
      artifactKey: outcome.artifactKey, updatedAt: ts,
    } : { status: "failed", statusMessage: "Failed", error: outcome.error, updatedAt: ts }, { merge: true });
    if (lock?.jobId === where.jobId) tx.delete(lockKey);
    return true;
  });
  if (completed) {
    if ("artifactKey" in outcome) publishNotebookEvent(where.orgId, where.notebookId, { type: "job.done", jobId: where.jobId, jobType: "backup.export", result: { expiresAt: outcome.expiresAt }, at: ts });
    else publishNotebookEvent(where.orgId, where.notebookId, { type: "job.failed", jobId: where.jobId, jobType: "backup.export", error: outcome.error, at: ts });
  }
  return completed;
}
