import { randomUUID } from "node:crypto";
import type { NotebookJob } from "@engineering-notebook/shared";
import type { JobDispatchPort } from "./jobDispatchPort.js";
import { dispatchOutboxEntry } from "./dispatchOutbox.js";
import { isJudgeCredential, type JobCredentialStore } from "./jobCredentialStore.js";
import {
  createJob,
  failJobAfterCreate,
} from "./jobStore.js";

export type EnqueueNotebookJobResult =
  | { ok: true; status: 202; job: NotebookJob }
  | { ok: false; status: 409; job: NotebookJob }
  | { ok: false; status: 503; error: string; code: string }
  | { ok: false; status: 502; error: string; code: string; jobId: string; detail?: string };

/**
 * Create a durable job (single-flight) and dispatch to the worker adapter.
 */
export async function enqueueNotebookJob(opts: {
  orgId: string;
  notebookId: string;
  type: string;
  resourceKey: string;
  /** Persisted on the job doc (never put secrets here). */
  payload?: Record<string, unknown>;
  /** Merged into worker dispatch only — e.g. ephemeral BYOK keys. */
  dispatchPayload?: Record<string, unknown>;
  credentialStore?: JobCredentialStore;
  createdBy: string;
  dispatch: JobDispatchPort;
}): Promise<EnqueueNotebookJobResult> {
  const {
    orgId,
    notebookId,
    type,
    resourceKey,
    createdBy,
    dispatch,
  } = opts;
  const payload = opts.payload || {};
  const workerPayload = { ...payload, ...(opts.dispatchPayload || {}) };

  if (!dispatch.supports(type)) {
    return {
      ok: false,
      status: 503,
      code: "job_dispatch_unavailable",
      error: `No worker configured for job type "${type}".`,
    };
  }

  const sensitive = opts.dispatchPayload || {};
  const needsCredential = dispatch.usesOutbox && Object.keys(sensitive).length > 0;
  if (dispatch.usesOutbox && ("byok" in payload || (needsCredential &&
      (type !== "judge" || Object.keys(sensitive).length !== 1 || !isJudgeCredential(sensitive.byok) || !opts.credentialStore)))) {
    return {
      ok: false, status: 503, code: "job_credentials_unavailable",
      error: "User-provided credentials require a secure handoff before this worker can be enabled.",
    };
  }

  const jobId = randomUUID();
  let credentialExpiresAtMs: number | undefined;
  if (needsCredential) {
    credentialExpiresAtMs = Date.now() + 30 * 60_000;
    try { await opts.credentialStore!.put(jobId, sensitive.byok as import("./jobCredentialStore.js").JudgeCredential, credentialExpiresAtMs); }
    catch { return { ok: false, status: 503, code: "job_credentials_unavailable", error: "Could not securely store credentials. Please try again." }; }
  }
  const cleanupCredential = async () => {
    if (credentialExpiresAtMs) await opts.credentialStore!.delete(jobId).catch(() => undefined);
  };
  // Do not delete the credential on an ambiguous transaction error: the job may
  // have committed. Its short expiry also cleans up an uncommitted secret.
  const reservation = await createJob({
    orgId,
    notebookId,
    jobId,
    type,
    resourceKey,
    payload,
    createdBy,
    useOutbox: dispatch.usesOutbox,
    credentialExpiresAtMs,
  });
  if (!reservation.created) {
    await cleanupCredential();
    return { ok: false, status: 409, job: reservation.job };
  }
  const { job } = reservation;

  if (dispatch.usesOutbox) {
    // The intent remains durable if Core stops or task creation is temporarily unavailable.
    await dispatchOutboxEntry(jobId, dispatch).catch(() => undefined);
    return { ok: true, status: 202, job };
  }

  try {
    await dispatch.enqueue({
      jobId,
      type,
      orgId,
      notebookId,
      payload: workerPayload,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code: string }).code)
        : "job_worker_error";
    const statusCode =
      err && typeof err === "object" && "statusCode" in err
        ? Number((err as { statusCode: number }).statusCode)
        : 502;
    const detail =
      err && typeof err === "object" && "detail" in err
        ? String((err as { detail: string }).detail)
        : undefined;

    await failJobAfterCreate({
      orgId,
      notebookId,
      jobId,
      type,
      resourceKey,
      error: message,
    });

    if (statusCode === 503) {
      return { ok: false, status: 503, code, error: message };
    }
    return { ok: false, status: 502, code, error: message, jobId, detail };
  }

  return { ok: true, status: 202, job };
}
