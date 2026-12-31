import { failJob, getJob } from "./jobStore.js";
import { failAbandonedJob } from "./leasedOutcomes.js";
import { jobRequiresLease } from "./workerLease.js";

export type JobWakeMessage = {
  jobId?: string;
  type?: string;
  orgId?: string;
  notebookId?: string;
  payload?: Record<string, unknown>;
};

/** Pub/Sub push HTTP envelope (GCP). */
export type PubSubPushEnvelope = {
  message?: {
    data?: string;
    messageId?: string;
    attributes?: Record<string, string>;
  };
  subscription?: string;
};

export function decodePubSubPushData(envelope: PubSubPushEnvelope): JobWakeMessage | null {
  const b64 = envelope.message?.data;
  if (!b64 || typeof b64 !== "string") return null;
  try {
    const raw = Buffer.from(b64, "base64").toString("utf8");
    const parsed = JSON.parse(raw) as JobWakeMessage;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * #47 S8 — terminal failure after Pub/Sub delivery exhausted.
 * Does **not** re-enqueue. Idempotent if job already finished.
 */
export async function handleDeadLetterJob(msg: JobWakeMessage): Promise<{
  ok: true;
  status: "failed" | "already_terminal" | "missing_fields";
  jobId?: string;
}> {
  const orgId = msg.orgId?.trim();
  const notebookId = msg.notebookId?.trim();
  const jobId = msg.jobId?.trim();
  if (!orgId || !notebookId || !jobId) {
    return { ok: true, status: "missing_fields" };
  }

  const existing = await getJob(orgId, notebookId, jobId);
  if (existing && (existing.status === "succeeded" || existing.status === "failed" || existing.status === "cancelled")) {
    return { ok: true, status: "already_terminal", jobId };
  }

  const typeHint = msg.type?.trim() || existing?.type || "unknown";
  const error = `Pub/Sub dead letter: delivery exhausted for ${typeHint} job (worker never completed).`;
  if (existing && jobRequiresLease(existing)) {
    if (existing.status === "running" && typeof existing.leaseExpiresAt === "number" && existing.leaseExpiresAt > Date.now()) {
      return { ok: true, status: "already_terminal", jobId };
    }
    await failAbandonedJob({ orgId, notebookId, jobId }, error);
    return { ok: true, status: "failed", jobId };
  }
  await failJob({ orgId, notebookId, jobId, error });
  return { ok: true, status: "failed", jobId };
}
