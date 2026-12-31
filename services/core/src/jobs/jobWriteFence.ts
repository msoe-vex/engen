import { jobLockPath, jobPath, type NotebookJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { getJob } from "./jobStore.js";
import { assertWorkerCreatorAccess } from "./workerAccess.js";
import { jobRequiresLease, ownsWorkerLease, type JobLocation } from "./workerLease.js";

const JUDGE_RESOURCE_KEYS = (rubricId: string) => [`rubric-normalize:${rubricId}`, `rubric-score:${rubricId}`];

const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

function writeFenceError(statusCode: number, message: string): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

export async function loadJobForWrite(where: JobLocation): Promise<NotebookJob> {
  const job = await getJob(where.orgId, where.notebookId, where.jobId);
  if (!job) throw writeFenceError(404, "job not found");
  return job;
}

/** Unleased Pub/Sub callbacks cannot mutate a job that requires a worker lease. */
export function assertLegacyCallbackAllowed(job: NotebookJob, leaseId?: string): void {
  if (!jobRequiresLease(job)) return;
  if (leaseId && ownsWorkerLease(job as unknown as Record<string, unknown>, job.type as "compile" | "judge" | "backup.export" | "backup.import", leaseId)) return;
  throw writeFenceError(409, "lease required");
}

/**
 * Recheck tenant access, lease, and lock ownership at the write boundary.
 * Publication must not rely on an earlier claim or heartbeat check.
 */
export async function assertJobWriteBoundary(where: JobLocation, opts: {
  type: NotebookJob["type"];
  leaseId?: string;
  requireLock?: boolean;
}): Promise<NotebookJob> {
  const job = await loadJobForWrite(where);
  if (job.type !== opts.type) throw writeFenceError(404, "job not found");
  if (TERMINAL.has(job.status)) throw writeFenceError(409, "job already finished");
  assertLegacyCallbackAllowed(job, opts.leaseId);
  if (jobRequiresLease(job) && !ownsWorkerLease(job as unknown as Record<string, unknown>, opts.type as "compile" | "judge" | "backup.export" | "backup.import", opts.leaseId || "")) {
    throw writeFenceError(409, "lease expired");
  }
  if (opts.requireLock !== false) {
    const lock = await getDocumentStore().get(jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey));
    if (lock?.jobId !== where.jobId) throw writeFenceError(409, "job lock lost");
  }
  await assertWorkerCreatorAccess(where, job);
  const current = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (!current) throw writeFenceError(404, "job not found");
  const latest = current as unknown as NotebookJob;
  if (TERMINAL.has(latest.status)) throw writeFenceError(409, "job already finished");
  assertLegacyCallbackAllowed(latest, opts.leaseId);
  if (jobRequiresLease(latest) && !ownsWorkerLease(current, opts.type as "compile" | "judge" | "backup.export" | "backup.import", opts.leaseId || "")) {
    throw writeFenceError(409, "lease expired");
  }
  return latest;
}

/** Rubric writes follow the in-flight normalize or score job for that rubric. */
export async function assertJudgeRubricWrite(orgId: string, notebookId: string, rubricId: string, jobId?: string, leaseId?: string): Promise<NotebookJob | null> {
  const store = getDocumentStore();
  for (const resourceKey of JUDGE_RESOURCE_KEYS(rubricId)) {
    const lock = await store.get(jobLockPath(orgId, notebookId, "judge", resourceKey));
    if (typeof lock?.jobId !== "string") continue;
    if (jobId && lock.jobId !== jobId) continue;
    const job = await getJob(orgId, notebookId, lock.jobId);
    if (!job || TERMINAL.has(job.status)) continue;
    await assertJobWriteBoundary({ orgId, notebookId, jobId: job.jobId }, { type: "judge", leaseId });
    return job;
  }
  if (jobId) {
    const job = await getJob(orgId, notebookId, jobId);
    if (job) await assertJobWriteBoundary({ orgId, notebookId, jobId }, { type: "judge", leaseId });
    return job;
  }
  return null;
}
