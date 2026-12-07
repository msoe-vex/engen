import type { FastifyInstance } from "fastify";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";
import { assertInternalOrPubSubPush } from "../http/pubsubPushAuth.js";
import { workerSchema } from "../http/validate.js";
import {
  decodePubSubPushData,
  handleDeadLetterJob,
  type JobWakeMessage,
  type PubSubPushEnvelope,
} from "../jobs/deadLetter.js";
import { completeJob, failJob, getJob, updateJobProgress } from "../jobs/jobStore.js";

/**
 * Generic worker callbacks (x-internal-secret).
 * Compile-specific snapshot/export stay on /internal/compile/*.
 */
export async function registerInternalJobRoutes(app: FastifyInstance) {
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

  app.post("/internal/jobs/:jobId/progress", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "status", "progress"]) } }, async (request, reply) => {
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
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const job = await updateJobProgress({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId,
      statusMessage: body.status,
      progress: body.progress,
    });
    if (!job) return reply.code(404).send({ error: "job not found" });
    return { ok: true, job };
  });

  app.post("/internal/jobs/:jobId/complete", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "result"]) } }, async (request, reply) => {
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
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const job = await completeJob({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId,
      result: body.result,
    });
    if (!job) return reply.code(404).send({ error: "job not found" });
    return { ok: true, job };
  });

  app.post("/internal/jobs/:jobId/fail", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId"], ["orgId", "notebookId", "error"]) } }, async (request, reply) => {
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
    };
    if (!body.orgId || !body.notebookId) {
      return reply.code(400).send({ error: "orgId and notebookId required" });
    }
    const existing = await getJob(body.orgId, body.notebookId, jobId);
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
