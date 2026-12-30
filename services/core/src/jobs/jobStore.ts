import {
  jobLockPath,
  jobPath,
  type NotebookJob,
  type NotebookJobStatus,
} from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { omitUndefined } from "../db/sanitize.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";
import { outboxPath } from "./dispatchOutbox.js";
import { cleanupJobCredential } from "./cleanupJobCredential.js";
import { jobRequiresLease, ownsWorkerLease } from "./workerLease.js";

function nowIso() {
  return new Date().toISOString();
}

const ACTIVE: NotebookJobStatus[] = ["queued", "running"];

export async function getJob(
  orgId: string,
  notebookId: string,
  jobId: string
): Promise<NotebookJob | null> {
  const data = await getDocumentStore().get(jobPath(orgId, notebookId, jobId));
  if (!data) return null;
  return data as unknown as NotebookJob;
}

export async function createJob(input: {
  orgId: string;
  notebookId: string;
  jobId: string;
  type: string;
  resourceKey: string;
  payload: Record<string, unknown>;
  createdBy: string;
  useOutbox?: boolean;
  credentialExpiresAtMs?: number;
}): Promise<{ job: NotebookJob; created: boolean }> {
  const ts = nowIso();
  const job: NotebookJob = {
    jobId: input.jobId,
    type: input.type,
    status: "queued",
    resourceKey: input.resourceKey,
    payload: input.payload,
    progress: 5,
    statusMessage: "Queued…",
    createdBy: input.createdBy,
    createdAt: ts,
    updatedAt: ts,
    orgId: input.orgId,
    notebookId: input.notebookId,
    ...(input.useOutbox ? { leaseRequired: true } : {}),
    ...(input.credentialExpiresAtMs ? { credentialExpiresAtMs: input.credentialExpiresAtMs } : {}),
  };
  const result = await getDocumentStore().runTransaction(async (tx) => {
    const lockKey = jobLockPath(input.orgId, input.notebookId, input.type, input.resourceKey);
    const lock = await tx.get(lockKey);
    if (lock && typeof lock.jobId === "string" && ACTIVE.includes(lock.status as NotebookJobStatus)) {
      const existing = await tx.get(jobPath(input.orgId, input.notebookId, lock.jobId));
      if (existing && ACTIVE.includes(existing.status as NotebookJobStatus)) {
        return { job: existing as unknown as NotebookJob, created: false };
      }
    }
    tx.set(jobPath(input.orgId, input.notebookId, input.jobId), job as unknown as Record<string, unknown>);
    tx.set(lockKey, { jobId: input.jobId, type: input.type, resourceKey: input.resourceKey, status: "queued", updatedAt: ts });
    if (input.useOutbox) tx.set(outboxPath(input.jobId), {
      version: 1, jobId: input.jobId, orgId: input.orgId, notebookId: input.notebookId,
      type: input.type, nextAttemptAt: 0, attempts: 0,
    });
    return { job, created: true };
  });

  if (!result.created) return result;

  publishNotebookEvent(input.orgId, input.notebookId, {
    type: "job.progress",
    jobId: job.jobId,
    jobType: job.type,
    status: job.statusMessage || "Queued…",
    progress: job.progress ?? 5,
    at: ts,
  });
  return result;
}

export async function updateJobProgress(input: {
  orgId: string;
  notebookId: string;
  jobId: string;
  statusMessage?: string;
  progress?: number;
  stage?: string;
  detail?: string;
  leaseId?: string;
}): Promise<NotebookJob | null> {
  const ts = nowIso();
  const result = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(input.orgId, input.notebookId, input.jobId);
    const data = await tx.get(key);
    if (!data) return null;
    const job = data as unknown as NotebookJob;
    if (!ACTIVE.includes(job.status)) return { job, changed: false };
    if (jobRequiresLease(data) && !ownsWorkerLease(data, job.type as "compile" | "judge" | "backup.export" | "backup.import", input.leaseId || "")) return { job, changed: false };
    const progress = Math.min(100, Math.max(0, Number(input.progress) || job.progress || 0));
    const statusMessage = input.statusMessage || job.statusMessage || "Working…";
    const lockKey = jobLockPath(input.orgId, input.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    tx.set(key, omitUndefined({
      status: "running",
      progress,
      statusMessage,
      stage: input.stage,
      detail: input.detail,
      updatedAt: ts,
    }) as Record<string, unknown>, { merge: true });
    if (lock?.jobId === input.jobId) tx.set(lockKey, { status: "running", updatedAt: ts }, { merge: true });
    return { job: { ...job, status: "running" as const, progress, statusMessage, updatedAt: ts }, changed: true };
  });
  if (!result) return null;
  if (!result.changed) return result.job;
  const { job } = result;

  publishNotebookEvent(input.orgId, input.notebookId, {
    type: "job.progress",
    jobId: input.jobId,
    jobType: job.type,
    status: job.statusMessage || "Working…",
    progress: job.progress ?? 0,
    stage: input.stage,
    detail: input.detail,
    at: ts,
  });

  return job;
}

export async function completeJob(input: {
  orgId: string;
  notebookId: string;
  jobId: string;
  result?: Record<string, unknown>;
}): Promise<NotebookJob | null> {
  const ts = nowIso();
  const result = await finishActiveJob(input, {
    status: "succeeded", progress: 100, statusMessage: "Done", result: input.result || {}, updatedAt: ts,
  });
  if (!result) return null;
  const { job, changed } = result;
  await cleanupJobCredential(job);
  if (!changed) return job;

  publishNotebookEvent(input.orgId, input.notebookId, {
    type: "job.done",
    jobId: input.jobId,
    jobType: job.type,
    result: input.result || {},
    at: ts,
  });

  return {
    ...job,
    status: "succeeded",
    progress: 100,
    statusMessage: "Done",
    result: input.result || {},
    updatedAt: ts,
  };
}

export async function failJob(input: {
  orgId: string;
  notebookId: string;
  jobId: string;
  error: string;
}): Promise<NotebookJob | null> {
  const ts = nowIso();
  const result = await finishActiveJob(input, {
    status: "failed", error: input.error, statusMessage: "Failed", updatedAt: ts,
  });
  if (!result) {
    // Still publish so UI unblocks even if job doc missing
    publishNotebookEvent(input.orgId, input.notebookId, {
      type: "job.failed",
      jobId: input.jobId,
      jobType: "unknown",
      error: input.error,
      at: nowIso(),
    });
    return null;
  }
  const { job, changed } = result;
  await cleanupJobCredential(job);
  if (!changed) return job;

  publishNotebookEvent(input.orgId, input.notebookId, {
    type: "job.failed",
    jobId: input.jobId,
    jobType: job.type,
    error: input.error,
    at: ts,
  });

  return { ...job, status: "failed", error: input.error, updatedAt: ts };
}

/** Atomically preserve terminal outcomes and only release the matching lock. */
async function finishActiveJob(
  input: { orgId: string; notebookId: string; jobId: string },
  updates: Record<string, unknown>,
): Promise<{ job: NotebookJob; changed: boolean } | null> {
  return getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(input.orgId, input.notebookId, input.jobId);
    const data = await tx.get(key);
    if (!data) return null;
    const job = data as unknown as NotebookJob;
    if (!ACTIVE.includes(job.status) || jobRequiresLease(data)) return { job, changed: false };
    const lockKey = jobLockPath(input.orgId, input.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    tx.set(key, updates, { merge: true });
    if (lock?.jobId === input.jobId) tx.delete(lockKey);
    return { job, changed: true };
  });
}

/** Mark job failed without requiring it was created (dispatch errors). */
export async function failJobAfterCreate(input: {
  orgId: string;
  notebookId: string;
  jobId: string;
  type: string;
  resourceKey: string;
  error: string;
}): Promise<void> {
  const ts = nowIso();
  const store = getDocumentStore();
  const path = jobPath(input.orgId, input.notebookId, input.jobId);
  const changed = await store.runTransaction(async (tx) => {
    const existing = await tx.get(path);
    const lockPath = jobLockPath(input.orgId, input.notebookId, input.type, input.resourceKey);
    const lock = await tx.get(lockPath);
    if (!existing || !ACTIVE.includes(existing.status as NotebookJobStatus) || jobRequiresLease(existing)) return false;
    tx.set(path, {
      status: "failed",
      error: input.error,
      statusMessage: "Failed",
      updatedAt: ts,
    }, { merge: true });
    if (lock?.jobId === input.jobId) tx.delete(lockPath);
    return true;
  });
  if (!changed) return;
  publishNotebookEvent(input.orgId, input.notebookId, {
    type: "job.failed",
    jobId: input.jobId,
    jobType: input.type,
    error: input.error,
    at: ts,
  });
}
