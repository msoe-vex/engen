import { randomUUID } from "node:crypto";
import { jobPath, type NotebookJob, type WorkerJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";

const leaseMs = 10 * 60_000;
export type JobLocation = { orgId: string; notebookId: string; jobId: string };
type JobType = WorkerJob["type"];
export type WorkerClaim = { state: "claimed"; leaseId: string } | { state: "busy" | "finished" | "missing" };

export function ownsWorkerLease(data: Record<string, unknown> | null, type: JobType, leaseId: string): boolean {
  return Boolean(data && data.type === type && data.status === "running" && data.leaseId === leaseId &&
    typeof data.leaseExpiresAt === "number" && data.leaseExpiresAt > Date.now());
}

export function jobRequiresLease(data: Record<string, unknown> | NotebookJob | null | undefined): boolean {
  return Boolean(data && (data.leaseRequired === true || (typeof data.leaseId === "string" && data.leaseId)));
}

export async function claimWorkerJob(where: JobLocation, type: JobType): Promise<WorkerClaim> {
  const leaseId = randomUUID();
  return getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!data || data.type !== type) return { state: "missing" };
    if (["succeeded", "failed", "cancelled"].includes(String(data.status))) return { state: "finished" };
    if (data.status !== "queued" && data.status !== "running") return { state: "missing" };
    if (data.status === "running" && typeof data.leaseExpiresAt === "number" && data.leaseExpiresAt > Date.now()) return { state: "busy" };
    tx.set(key, { status: "running", leaseId, leaseExpiresAt: Date.now() + leaseMs, updatedAt: new Date().toISOString() }, { merge: true });
    return { state: "claimed", leaseId };
  });
}

export async function checkWorkerLease(where: JobLocation, type: JobType, leaseId: string): Promise<NotebookJob | null> {
  const data = await getDocumentStore().get(jobPath(where.orgId, where.notebookId, where.jobId));
  return ownsWorkerLease(data, type, leaseId) ? data as unknown as NotebookJob : null;
}

export async function renewWorkerLease(where: JobLocation, type: JobType, leaseId: string, progress: number, message: string): Promise<boolean> {
  const clamped = Math.min(99, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const updated = await getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!ownsWorkerLease(data, type, leaseId)) return false;
    tx.set(key, { leaseExpiresAt: Date.now() + leaseMs, progress: clamped, statusMessage: message, updatedAt: new Date().toISOString() }, { merge: true });
    return true;
  });
  if (updated) publishNotebookEvent(where.orgId, where.notebookId, { type: "job.progress", jobId: where.jobId, jobType: type, status: message, progress: clamped, at: new Date().toISOString() });
  return updated;
}

export async function releaseWorkerLease(where: JobLocation, type: JobType, leaseId: string): Promise<boolean> {
  return getDocumentStore().runTransaction(async (tx) => {
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const data = await tx.get(key);
    if (!ownsWorkerLease(data, type, leaseId)) return false;
    tx.set(key, { status: "queued", leaseId: null, leaseExpiresAt: null, statusMessage: "Retrying…", updatedAt: new Date().toISOString() }, { merge: true });
    return true;
  });
}
