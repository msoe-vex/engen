import type { FastifyInstance } from "fastify";
import { assertInternalSecret } from "../http/internalAuth.js";
import { assertInternalOrPubSubPush } from "../http/pubsubPushAuth.js";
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
  app.post("/internal/jobs/dead-letter", async (request, reply) => {
    const denied = await assertInternalOrPubSubPush(request, reply);
    if (denied) return denied;

    const body = (request.body || {}) as PubSubPushEnvelope & JobWakeMessage;
    const fromPush = decodePubSubPushData(body);
    const msg: JobWakeMessage = fromPush || {
      jobId: body.jobId,
      type: body.type,
      orgId: body.orgId,
      notebookId: body.notebookId,
      payload: body.payload,
    };

    const result = await handleDeadLetterJob(msg);
    if (result.status === "missing_fields") {
      // Ack poison envelopes so Pub/Sub does not tight-loop the DLQ subscription.
      return reply.code(200).send({ ok: true, ignored: true, reason: "missing_fields" });
    }
    return { ok: true, ...result };
  });

  app.post("/internal/jobs/:jobId/progress", async (request, reply) => {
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

  app.post("/internal/jobs/:jobId/complete", async (request, reply) => {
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

  app.post("/internal/jobs/:jobId/fail", async (request, reply) => {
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
