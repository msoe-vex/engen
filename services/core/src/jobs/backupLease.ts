import { jobLockPath, jobPath } from "@engineering-notebook/shared";
import { getDocumentStore, type DocumentTransaction } from "../db/documentStore.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";
import { checkWorkerLease, claimWorkerJob, releaseWorkerLease, renewWorkerLease, type JobLocation } from "./workerLease.js";

type BackupType = "backup.export" | "backup.import";

export const claimBackupExport = (where: JobLocation) => claimWorkerJob(where, "backup.export");
export const renewBackupLease = (where: JobLocation, leaseId: string, progress: number, message: string) => renewWorkerLease(where, "backup.export", leaseId, progress, message);
export const releaseBackupLease = (where: JobLocation, leaseId: string) => releaseWorkerLease(where, "backup.export", leaseId);

export async function checkBackupJobLease(where: JobLocation, leaseId: string) {
  const data = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  const type = data?.type;
  if (type !== "backup.export" && type !== "backup.import") return null;
  return checkWorkerLease(where, type, leaseId);
}

type PrepareWrites = (tx: DocumentTransaction) => Promise<() => void>;

async function finishBackupJob(where: JobLocation, leaseId: string, type: BackupType, outcome: { artifactKey?: string; expiresAt?: string; error?: string; result?: Record<string, unknown> }, prepare?: PrepareWrites): Promise<boolean> {
  const ts = new Date().toISOString();
  const completed = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== type || data.status !== "running" || data.leaseId !== leaseId ||
        typeof data.leaseExpiresAt !== "number" || data.leaseExpiresAt <= Date.now()) return false;
    const lockKey = jobLockPath(where.orgId, where.notebookId, type, String(data.resourceKey));
    const lock = await tx.get(lockKey);
    const ok = !outcome.error;
    // Firestore requires every read before the first write.
    const write = prepare ? await prepare(tx) : undefined;
    write?.();
    tx.set(key, ok ? {
      status: "succeeded", progress: 100, statusMessage: "Done",
      ...(outcome.expiresAt ? { result: { expiresAt: outcome.expiresAt }, artifactKey: outcome.artifactKey } : {}),
      ...(outcome.result ? { result: outcome.result } : {}),
      updatedAt: ts,
    } : { status: "failed", statusMessage: "Failed", error: outcome.error, updatedAt: ts }, { merge: true });
    if (lock?.jobId === where.jobId) tx.delete(lockKey);
    return true;
  });
  if (completed) {
    if (!outcome.error) publishNotebookEvent(where.orgId, where.notebookId, { type: "job.done", jobId: where.jobId, jobType: type, result: outcome.expiresAt ? { expiresAt: outcome.expiresAt } : outcome.result || {}, at: ts });
    else publishNotebookEvent(where.orgId, where.notebookId, { type: "job.failed", jobId: where.jobId, jobType: type, error: outcome.error, at: ts });
  }
  return completed;
}

/** Finish only for the current lease, and release only this job's lock. */
export const finishBackupExport = (where: JobLocation, leaseId: string, outcome: { artifactKey: string; expiresAt: string } | { error: string }) =>
  finishBackupJob(where, leaseId, "backup.export", outcome);
export const finishBackupImport = (where: JobLocation, leaseId: string, outcome: { error?: string; result?: Record<string, unknown> } = {}, prepare?: PrepareWrites) =>
  finishBackupJob(where, leaseId, "backup.import", outcome, prepare);
