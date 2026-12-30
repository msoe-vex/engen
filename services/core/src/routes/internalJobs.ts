import type { FastifyInstance } from "fastify";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";
import { assertInternalOrPubSubPush, assertInternalOrSchedulerOidc } from "../http/pubsubPushAuth.js";
import { judgeResultSchema, workerSchema } from "../http/validate.js";
import {
  decodePubSubPushData,
  handleDeadLetterJob,
  type JobWakeMessage,
  type PubSubPushEnvelope,
} from "../jobs/deadLetter.js";
import { completeJob, failJob, getJob, updateJobProgress } from "../jobs/jobStore.js";
import { assertLegacyCallbackAllowed, loadJobForWrite } from "../jobs/jobWriteFence.js";
import { jobRequiresLease } from "../jobs/workerLease.js";
import { reconcileDispatchOutbox } from "../jobs/dispatchOutbox.js";
import { jobDispatch } from "./orgHelpers.js";
import { checkWorkerLease, claimWorkerJob, releaseWorkerLease, renewWorkerLease } from "../jobs/workerLease.js";
import { assertWorkerCreatorAccess } from "../jobs/workerAccess.js";
import { jobCredentialStore } from "../jobs/createJobCredentialStore.js";
import type { JobCredentialStore } from "../jobs/jobCredentialStore.js";
import type { JobDispatchPort } from "../jobs/jobDispatchPort.js";
import type { WorkerJob } from "@engineering-notebook/shared";
import { completeLeasedJudgment, failLeasedWorkerJob } from "../jobs/leasedOutcomes.js";

/**
 * Generic worker callbacks (x-internal-secret).
 * Compile-specific snapshot/export stay on /internal/compile/*.
 */
export async function registerInternalJobRoutes(app: FastifyInstance, credentials: JobCredentialStore | null = jobCredentialStore, dispatch: JobDispatchPort = jobDispatch) {
  app.post("/internal/jobs/reconcile-dispatch", async (request, reply) => {
    if (await assertInternalOrSchedulerOidc(request, reply)) return reply;
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    return reconcileDispatchOutbox(dispatch);
  });
  const identityFields = ["orgId", "notebookId", "jobId", "type"] as const;
  app.post("/internal/jobs/claim", {
    preValidation: requireInternalPreValidation,
    schema: { body: workerSchema([...identityFields], [...identityFields]) },
  }, async (request, reply) => {
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    const where = request.body as Omit<WorkerJob, "version">;
    const job = await getJob(where.orgId, where.notebookId, where.jobId);
    if (!job || job.type !== where.type) return reply.code(404).send({ error: "job not found" });
    if (["succeeded", "failed", "cancelled"].includes(job.status)) return { state: "finished" };
    await assertWorkerCreatorAccess(where, job);
    const claim = await claimWorkerJob(where, where.type);
    if (claim.state === "busy") return reply.code(409).send(claim);
    if (claim.state !== "claimed") return claim;
    const current = await checkWorkerLease(where, where.type, claim.leaseId);
    if (!current) return reply.code(409).send({ error: "lease expired" });
    await assertWorkerCreatorAccess(where, current);
    return { ...claim, payload: current.payload };
  });
  app.post("/internal/jobs/heartbeat", {
    preValidation: requireInternalPreValidation,
    schema: { body: workerSchema([...identityFields, "leaseId"], [...identityFields, "leaseId", "status", "progress"]) },
  }, async (request, reply) => {
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    const body = request.body as Omit<WorkerJob, "version"> & { leaseId: string; status?: string; progress?: number };
    const job = await checkWorkerLease(body, body.type, body.leaseId);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    await assertWorkerCreatorAccess(body, job);
    const ok = await renewWorkerLease(body, body.type, body.leaseId, body.progress ?? job.progress ?? 0, body.status || job.statusMessage || "Working…");
    return reply.code(ok ? 200 : 409).send(ok ? { ok: true } : { error: "lease expired" });
  });
  app.post("/internal/jobs/retry", {
    preValidation: requireInternalPreValidation,
    schema: { body: workerSchema([...identityFields, "leaseId"], [...identityFields, "leaseId"]) },
  }, async (request, reply) => {
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    const body = request.body as Omit<WorkerJob, "version"> & { leaseId: string };
    const job = await checkWorkerLease(body, body.type, body.leaseId);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    await assertWorkerCreatorAccess(body, job);
    const ok = await releaseWorkerLease(body, body.type, body.leaseId);
    return reply.code(ok ? 200 : 409).send(ok ? { ok: true } : { error: "lease expired" });
  });
  app.post("/internal/jobs/credentials", {
    preValidation: requireInternalPreValidation,
    schema: { body: workerSchema(["orgId", "notebookId", "jobId", "leaseId"], ["orgId", "notebookId", "jobId", "leaseId"]) },
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!dispatch.usesOutbox || !credentials) return reply.code(503).send({ error: "credential store unavailable" });
    const where = request.body as { orgId: string; notebookId: string; jobId: string; leaseId: string };
    const job = await checkWorkerLease(where, "judge", where.leaseId);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    await assertWorkerCreatorAccess(where, job);
    const expiresAt = job.credentialExpiresAtMs;
    if (typeof expiresAt !== "number" || expiresAt <= Date.now()) return reply.code(410).send({ error: "credentials expired; resubmit the job" });
    const credential = await credentials.get(where.jobId, expiresAt);
    if (!credential) return reply.code(410).send({ error: "credentials unavailable; resubmit the job" });
    const current = await checkWorkerLease(where, "judge", where.leaseId);
    if (!current || current.credentialExpiresAtMs !== expiresAt || expiresAt <= Date.now()) return reply.code(409).send({ error: "lease expired" });
    await assertWorkerCreatorAccess(where, current);
    return { credential };
  });
  app.post("/internal/jobs/judge-result", {
    preValidation: requireInternalPreValidation,
    schema: { body: {
      ...workerSchema(["orgId", "notebookId", "jobId", "leaseId", "judgmentId", "result"], ["orgId", "notebookId", "jobId", "leaseId", "judgmentId", "result"]),
      properties: { ...workerSchema([], ["orgId", "notebookId", "jobId", "leaseId", "judgmentId"]).properties, result: { ...judgeResultSchema, properties: { ...judgeResultSchema.properties, deletedAt: false } } },
    } },
  }, async (request, reply) => {
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    const body = request.body as { orgId: string; notebookId: string; jobId: string; leaseId: string; judgmentId: string; result: Record<string, unknown> };
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job || job.type !== "judge") return reply.code(404).send({ error: "job not found" });
    await assertWorkerCreatorAccess(body, job);
    const outcome = await completeLeasedJudgment(body, body.leaseId, body.judgmentId, body.result);
    if (outcome.state === "missing") return reply.code(404).send({ error: "judgment not found" });
    if (outcome.state === "conflict") return reply.code(409).send({ error: "lease expired or job does not match" });
    return { state: outcome.state };
  });
  app.post("/internal/jobs/fail", {
    preValidation: requireInternalPreValidation,
    schema: { body: workerSchema([...identityFields, "leaseId"], [...identityFields, "leaseId", "error"]) },
  }, async (request, reply) => {
    if (!dispatch.usesOutbox) return reply.code(503).send({ error: "durable dispatch is not configured" });
    const body = request.body as Omit<WorkerJob, "version"> & { leaseId: string; error?: string };
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job || job.type !== body.type) return reply.code(404).send({ error: "job not found" });
    await assertWorkerCreatorAccess(body, job);
    const state = await failLeasedWorkerJob(body, body.type, body.leaseId, body.error || "");
    if (state === "missing") return reply.code(404).send({ error: "job not found" });
    if (state === "conflict") return reply.code(409).send({ error: "lease expired" });
    if (state === "unsupported") return reply.code(400).send({ error: "unsupported job failure" });
    return { state };
  });
  /**
   * #47 S8 — Pub/Sub dead-letter push (or test JSON).
   * Marks the job failed + SSE; never re-publishes to worker topics.
   */
  app.post("/internal/jobs/dead-letter", {
    attachValidation: true,
    preValidation: async (request, reply) => {
      if (await assertInternalOrPubSubPush(request, reply)) return reply;
      request.body ??= {};
    },
    schema: { body: {
      type: "object", properties: {
        message: { type: "object", properties: { data: { type: "string", maxLength: 1_000_000 }, messageId: { type: "string", maxLength: 512 }, attributes: { type: "object", additionalProperties: { type: "string", maxLength: 4096 } } }, additionalProperties: true },
        subscription: { type: "string", maxLength: 1024 }, jobId: { type: "string", maxLength: 512 },
        type: { type: "string", maxLength: 128 }, orgId: { type: "string", maxLength: 512 },
        notebookId: { type: "string", maxLength: 512 }, payload: { type: "object" },
      }, additionalProperties: true,
    } },
  }, async (request, reply) => {
    // Acknowledge malformed dead-letter envelopes to avoid infinite Pub/Sub retries.
    if (request.validationError) return reply.code(200).send({ ok: true, ignored: true, reason: "missing_fields" });

    const body = (request.body || {}) as PubSubPushEnvelope & JobWakeMessage;
    const fromPush = decodePubSubPushData(body);
    const msg: JobWakeMessage = fromPush || {
      jobId: body.jobId,
      type: body.type,
      orgId: body.orgId,
      notebookId: body.notebookId,
      payload: body.payload,
    };

    if ([msg.orgId, msg.notebookId, msg.jobId].some((value) => typeof value !== "string" || !value.trim() || value.length > 512 || value.includes("/") || value === "." || value === "..") || (msg.type !== undefined && (typeof msg.type !== "string" || msg.type.length > 128))) {
      return reply.code(200).send({ ok: true, ignored: true, reason: "missing_fields" });
    }

    const result = await handleDeadLetterJob(msg);
    if (result.status === "missing_fields") {
      // Ack poison envelopes so Pub/Sub does not tight-loop the DLQ subscription.
      return reply.code(200).send({ ok: true, ignored: true, reason: "missing_fields" });
    }
    return result;
  });

  app.post("/internal/jobs/:jobId/progress", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "status", "progress", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const { jobId } = request.params as { jobId: string };
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      status?: string;
      progress?: number;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const existing = await loadJobForWrite({ orgId: body.orgId, notebookId: body.notebookId, jobId });
    assertLegacyCallbackAllowed(existing, body.leaseId);
    const job = await updateJobProgress({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId,
      statusMessage: body.status,
      progress: body.progress,
      leaseId: body.leaseId,
    });
    if (!job) return reply.code(404).send({ error: "job not found" });
    return { ok: true, job };
  });

  app.post("/internal/jobs/:jobId/complete", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "result", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const { jobId } = request.params as { jobId: string };
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      result?: Record<string, unknown>;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const existingComplete = await getJob(body.orgId, body.notebookId, jobId);
    if (existingComplete) assertLegacyCallbackAllowed(existingComplete, body.leaseId);
    if (existingComplete && jobRequiresLease(existingComplete)) return reply.code(409).send({ error: "lease required" });
    const job = await completeJob({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId,
      result: body.result,
    });
    if (!job) return reply.code(404).send({ error: "job not found" });
    return { ok: true, job };
  });

  app.post("/internal/jobs/:jobId/fail", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "error", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const { jobId } = request.params as { jobId: string };
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      error?: string;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const existing = await getJob(body.orgId, body.notebookId, jobId);
    if (existing) assertLegacyCallbackAllowed(existing, body.leaseId);
    if (existing && jobRequiresLease(existing)) return reply.code(409).send({ error: "lease required" });
    await failJob({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId,
      error: body.error || "job failed",
    });
    if (!existing) return reply.code(404).send({ error: "job not found" });
    return { ok: true };
  });
}
