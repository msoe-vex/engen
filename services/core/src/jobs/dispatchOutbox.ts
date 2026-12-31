import { randomUUID } from "node:crypto";
import { jobPath, parseWorkerJob, type WorkerJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import type { JobDispatchPort } from "./jobDispatchPort.js";
import { failAbandonedJob } from "./leasedOutcomes.js";

const collection = "jobDispatchOutbox";
const claimMs = 60_000;
export const outboxPath = (jobId: string) => `${collection}/${jobId}`;

/** Claiming also moves the record out of the due query until the claim expires. */
export async function dispatchOutboxEntry(jobId: string, dispatch: JobDispatchPort): Promise<"sent" | "pending" | "ignored"> {
  const store = getDocumentStore();
  const key = outboxPath(jobId);
  const claimId = randomUUID();
  const claim = await store.runTransaction(async (tx) => {
    const entry = await tx.get(key);
    if (!entry || typeof entry.nextAttemptAt !== "number" || entry.nextAttemptAt > Date.now()) return null;
    let envelope: WorkerJob;
    try {
      envelope = parseWorkerJob({ version: entry.version, jobId: entry.jobId, orgId: entry.orgId, notebookId: entry.notebookId, type: entry.type });
      if (envelope.jobId !== jobId) throw new Error("Mismatched outbox ID");
    } catch {
      // Keep malformed records for inspection, but do not let them starve the queue.
      tx.set(key, { nextAttemptAt: Date.now() + 24 * 60 * 60_000, invalid: true }, { merge: true });
      return null;
    }
    const job = await tx.get(jobPath(envelope.orgId, envelope.notebookId, envelope.jobId));
    if (!job || job.type !== envelope.type || ["succeeded", "failed", "cancelled"].includes(String(job.status))) {
      tx.delete(key);
      return null;
    }
    // A live worker lease means delivery already reached a worker; keep the
    // intent so a later release or expiry can be retried without exhausting
    // the job while it is still running.
    if (job.status === "running" && typeof job.leaseExpiresAt === "number" && job.leaseExpiresAt > Date.now()) {
      tx.set(key, { claimId: null, nextAttemptAt: Date.now() + 60_000 }, { merge: true });
      return null;
    }
    if (job.status !== "queued" && job.status !== "running") {
      tx.delete(key);
      return null;
    }
    tx.set(key, { claimId, nextAttemptAt: Date.now() + claimMs }, { merge: true });
    return { envelope, attempts: typeof entry.attempts === "number" ? entry.attempts : 0 };
  });
  if (!claim) return "ignored";

  let delivered = false;
  try {
    if (!dispatch.supports(claim.envelope.type)) throw new Error("Worker is not configured");
    await dispatch.enqueue({ ...claim.envelope, payload: {} });
    delivered = true;
  } catch {
    // The task name is deterministic, so a create with an unknown outcome is safe to retry.
  }
  const updated = await store.runTransaction(async (tx) => {
    const current = await tx.get(key);
    if (!current || current.claimId !== claimId) return { exhausted: false as const };
    const attempts = Math.min(claim.attempts + 1, 20);
    if (attempts >= 20) {
      tx.delete(key);
      return { exhausted: true as const, envelope: claim.envelope };
    }
    // Keep the intent until the job is terminal so a lost delivery or released lease can be retried.
    const delay = delivered ? 60_000 : Math.min(5 * 60_000, 1000 * 2 ** Math.min(attempts, 8));
    tx.set(key, { claimId: null, attempts, nextAttemptAt: Date.now() + delay }, { merge: true });
    return { exhausted: false as const };
  });
  if (updated.exhausted) {
    await failAbandonedJob(updated.envelope, "Job delivery was exhausted. Please try again.");
    return "pending";
  }
  return delivered ? "sent" : "pending";
}

/** Called by an authenticated scheduler; bounded batches avoid an unbounded request. */
export async function reconcileDispatchOutbox(dispatch: JobDispatchPort, limit = 50): Promise<{ examined: number; sent: number }> {
  const rows = await getDocumentStore().query(collection, {
    where: [{ field: "nextAttemptAt", op: "<=", value: Date.now() }],
    orderBy: { field: "nextAttemptAt", direction: "asc" }, limit,
  });
  let sent = 0;
  for (const row of rows) {
    if (typeof row.id === "string" && (await dispatchOutboxEntry(row.id, dispatch)) === "sent") sent++;
  }
  return { examined: rows.length, sent };
}
