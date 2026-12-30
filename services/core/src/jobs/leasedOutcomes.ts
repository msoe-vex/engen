import { jobLockPath, jobPath, judgmentPath, rubricPath, type NotebookJob, type WorkerJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";
import { cleanupJobCredential } from "./cleanupJobCredential.js";
import { assertWorkerCreatorAccess } from "./workerAccess.js";
import { ownsWorkerLease, type JobLocation } from "./workerLease.js";

type Outcome = { state: "completed"; judgment: Record<string, unknown> } | { state: "finished" | "conflict" | "missing" };
type CompileOutcome = { state: "completed" | "finished" | "conflict" | "missing" };

async function authorizeWrite(where: JobLocation, job: NotebookJob): Promise<void> {
  if (["succeeded", "failed", "cancelled"].includes(job.status)) return;
  await assertWorkerCreatorAccess(where, job);
}

/** Commit a score and its terminal job status only for the current worker. */
export async function completeLeasedJudgment(where: JobLocation, leaseId: string, judgmentId: string, result: Record<string, unknown>): Promise<Outcome> {
  const existing = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (existing) await authorizeWrite(where, existing as unknown as NotebookJob);
  const timestamp = new Date().toISOString();
  const completed = await getDocumentStore().runTransaction(async (tx) => {
    const jobKey = jobPath(where.orgId, where.notebookId, where.jobId);
    const rawJob = await tx.get(jobKey);
    if (!rawJob || rawJob.type !== "judge") return { state: "missing" as const };
    const job = rawJob as unknown as NotebookJob;
    if (job.status === "succeeded" && job.result?.judgmentId === judgmentId) return { state: "finished" as const };
    if (!ownsWorkerLease(rawJob, "judge", leaseId) || job.payload?.phase !== "score" || job.payload?.judgmentId !== judgmentId) return { state: "conflict" as const };
    const resultKey = judgmentPath(where.orgId, where.notebookId, judgmentId);
    const judgment = await tx.get(resultKey);
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    if (!judgment || judgment.deletedAt) return { state: "missing" as const };
    if (lock?.jobId !== where.jobId || (result.rubricId !== undefined && result.rubricId !== judgment.rubricId)) return { state: "conflict" as const };
    const merged: Record<string, unknown> = { ...judgment, ...result, id: judgmentId, orgId: where.orgId, notebookId: where.notebookId, status: "completed", jobId: where.jobId, updatedAt: timestamp };
    const jobResult = { judgmentId, ...(typeof merged.totalPoints === "number" ? { totalPoints: merged.totalPoints } : {}), ...(typeof merged.totalMaxPoints === "number" ? { totalMaxPoints: merged.totalMaxPoints } : {}) };
    tx.set(resultKey, merged);
    tx.set(jobKey, { status: "succeeded", progress: 100, statusMessage: "Done", result: jobResult, updatedAt: timestamp }, { merge: true });
    tx.delete(lockKey);
    return { state: "completed" as const, judgment: merged, job, jobResult };
  });
  if (completed.state !== "completed") return completed;
  await cleanupJobCredential(completed.job);
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.done", jobId: where.jobId, jobType: "judge", result: completed.jobResult, at: timestamp });
  publishNotebookEvent(where.orgId, where.notebookId, { type: "notebook.updated", notebook: { id: where.notebookId }, at: timestamp });
  return { state: "completed", judgment: completed.judgment };
}

/** Publish a compile preview only for the current worker lease. */
export async function completeLeasedCompile(where: JobLocation, leaseId: string, result: Record<string, unknown>): Promise<CompileOutcome> {
  const existing = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (existing) await authorizeWrite(where, existing as unknown as NotebookJob);
  const timestamp = new Date().toISOString();
  const completed = await getDocumentStore().runTransaction(async (tx) => {
    const jobKey = jobPath(where.orgId, where.notebookId, where.jobId);
    const rawJob = await tx.get(jobKey);
    if (!rawJob || rawJob.type !== "compile") return { state: "missing" as const };
    const job = rawJob as unknown as NotebookJob;
    if (job.status === "succeeded") return { state: "finished" as const };
    if (!ownsWorkerLease(rawJob, "compile", leaseId)) return { state: "conflict" as const };
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    if (lock?.jobId !== where.jobId) return { state: "conflict" as const };
    tx.set(jobKey, { status: "succeeded", progress: 100, statusMessage: "Done", result, updatedAt: timestamp }, { merge: true });
    tx.delete(lockKey);
    return { state: "completed" as const, job };
  });
  if (completed.state !== "completed") return completed;
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.done", jobId: where.jobId, jobType: "compile", result, at: timestamp });
  return { state: "completed" };
}

/** Mark a normalize job succeeded only for the current lease. Source cleanup stays outside the transaction. */
export async function completeLeasedNormalize(where: JobLocation, leaseId: string, rubricId: string): Promise<CompileOutcome> {
  const existing = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (existing) await authorizeWrite(where, existing as unknown as NotebookJob);
  const timestamp = new Date().toISOString();
  const completed = await getDocumentStore().runTransaction(async (tx) => {
    const jobKey = jobPath(where.orgId, where.notebookId, where.jobId);
    const rawJob = await tx.get(jobKey);
    if (!rawJob || rawJob.type !== "judge") return { state: "missing" as const };
    const job = rawJob as unknown as NotebookJob;
    if (job.status === "succeeded" && job.result?.phase === "normalize") return { state: "finished" as const };
    if (!ownsWorkerLease(rawJob, "judge", leaseId) || job.payload?.phase !== "normalize" || job.payload?.rubricId !== rubricId) return { state: "conflict" as const };
    const rubric = await tx.get(rubricPath(where.orgId, where.notebookId, rubricId));
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    if (!rubric || rubric.deletedAt) return { state: "missing" as const };
    if (lock?.jobId !== where.jobId) return { state: "conflict" as const };
    tx.set(jobKey, { status: "succeeded", progress: 100, statusMessage: "Done", result: { rubricId, phase: "normalize" }, updatedAt: timestamp }, { merge: true });
    tx.delete(lockKey);
    return { state: "completed" as const, job };
  });
  if (completed.state !== "completed") return completed;
  await cleanupJobCredential(completed.job);
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.done", jobId: where.jobId, jobType: "judge", result: { rubricId, phase: "normalize" }, at: timestamp });
  return { state: "completed" };
}

/** Fail a compile or judge job without letting a stale delivery change its result. */
export async function failLeasedWorkerJob(where: JobLocation, type: WorkerJob["type"], leaseId: string, detail: string): Promise<"failed" | "finished" | "conflict" | "missing" | "unsupported"> {
  const existing = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  if (existing) await authorizeWrite(where, existing as unknown as NotebookJob);
  const timestamp = new Date().toISOString();
  // Provider errors can contain a user-supplied key; never persist those details.
  const error = type === "judge" ? "Judgment failed. Please try again." : detail || "Compilation failed.";
  const outcome = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== type) return { state: "missing" as const };
    const job = data as unknown as NotebookJob;
    if (["succeeded", "failed", "cancelled"].includes(job.status)) return { state: "finished" as const };
    if (!ownsWorkerLease(data, type, leaseId)) return { state: "conflict" as const };
    const phase = job.payload?.phase;
    const judgmentId = typeof job.payload?.judgmentId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(job.payload.judgmentId) ? job.payload.judgmentId : null;
    const rubricId = typeof job.payload?.rubricId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(job.payload.rubricId) ? job.payload.rubricId : null;
    if (type === "judge" && phase !== "score" && phase !== "normalize") return { state: "unsupported" as const };
    if (type === "judge" && phase === "score" && !judgmentId) return { state: "unsupported" as const };
    if (type === "judge" && phase === "normalize" && !rubricId) return { state: "unsupported" as const };
    if (type !== "compile" && type !== "judge" && type !== "backup.export" && type !== "backup.import") return { state: "unsupported" as const };
    const resultKey = type === "judge" && phase === "score" && judgmentId ? judgmentPath(where.orgId, where.notebookId, judgmentId) : null;
    const rubricKey = type === "judge" && phase === "normalize" && rubricId ? rubricPath(where.orgId, where.notebookId, rubricId) : null;
    const judgment = resultKey ? await tx.get(resultKey) : null;
    const rubric = rubricKey ? await tx.get(rubricKey) : null;
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    if (lock?.jobId !== where.jobId) return { state: "conflict" as const };
    if (resultKey && judgment && !judgment.deletedAt) tx.set(resultKey, { status: "failed", error, updatedAt: timestamp }, { merge: true });
    if (rubricKey && rubric && !rubric.deletedAt && rubric.status !== "ready") tx.set(rubricKey, { status: "failed", error, updatedAt: timestamp }, { merge: true });
    tx.set(key, { status: "failed", error, statusMessage: "Failed", updatedAt: timestamp }, { merge: true });
    tx.delete(lockKey);
    return { state: "failed" as const, job };
  });
  if (outcome.state !== "failed") return outcome.state;
  await cleanupJobCredential(outcome.job);
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.failed", jobId: where.jobId, jobType: type, error, at: timestamp });
  return "failed";
}

/** Fail a leased job whose delivery was exhausted or never claimed. */
export async function failAbandonedJob(where: JobLocation, error: string): Promise<boolean> {
  const timestamp = new Date().toISOString();
  const failed = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || !["queued", "running"].includes(String(data.status))) return null;
    if (data.status === "running" && typeof data.leaseExpiresAt === "number" && data.leaseExpiresAt > Date.now()) return null;
    const job = data as unknown as NotebookJob;
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    tx.set(key, { status: "failed", error, statusMessage: "Failed", leaseId: null, leaseExpiresAt: null, updatedAt: timestamp }, { merge: true });
    if (lock?.jobId === where.jobId) tx.delete(lockKey);
    return job;
  });
  if (!failed) return false;
  await cleanupJobCredential(failed);
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.failed", jobId: where.jobId, jobType: failed.type, error, at: timestamp });
  return true;
}

/** Cancel an active job so late workers cannot publish. */
export async function cancelJob(where: JobLocation): Promise<NotebookJob | null> {
  const timestamp = new Date().toISOString();
  const cancelled = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data) return null;
    const job = data as unknown as NotebookJob;
    if (!["queued", "running"].includes(job.status)) return job;
    const lockKey = jobLockPath(where.orgId, where.notebookId, job.type, job.resourceKey);
    const lock = await tx.get(lockKey);
    tx.set(key, { status: "cancelled", leaseId: null, leaseExpiresAt: null, statusMessage: "Cancelled", updatedAt: timestamp }, { merge: true });
    if (lock?.jobId === where.jobId) tx.delete(lockKey);
    return { ...job, status: "cancelled" as const, updatedAt: timestamp };
  });
  if (!cancelled || cancelled.status !== "cancelled") return cancelled;
  await cleanupJobCredential(cancelled);
  publishNotebookEvent(where.orgId, where.notebookId, { type: "job.failed", jobId: where.jobId, jobType: cancelled.type, error: "Cancelled", at: timestamp });
  return cancelled;
}
