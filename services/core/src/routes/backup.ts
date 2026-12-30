import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { getUser } from "../http/authPlugin.js";
import { limitCompileOrJudgeJob, rateLimitReply } from "../http/rateLimit.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import { isOrgAdminPlus } from "../rbac.js";
import type { StoragePort } from "../storage/storagePort.js";
import { assertNotebookAccess, assertNotebookWritable, jobDispatch } from "./orgHelpers.js";

export async function registerBackupRoutes(app: FastifyInstance, storage: StoragePort): Promise<void> {
  app.post("/org/:orgId/notebook/:notebookId/backup/export", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookAccess(user, orgId, notebookId);
    if (!jobDispatch.supports("backup.export")) return reply.code(503).send({ error: "job_dispatch_unavailable", message: "No worker configured for job type \"backup.export\"." });
    const limited = limitCompileOrJudgeJob(user.uid, { adminPlus: isOrgAdminPlus(role, user) });
    if (!limited.ok) return rateLimitReply(reply, limited);
    const resourceKey = `user_${createHash("sha256").update(user.uid).digest("hex")}`;
    const result = await enqueueNotebookJob({ orgId, notebookId, type: "backup.export", resourceKey, createdBy: user.uid, dispatch: jobDispatch });
    if (result.ok) return reply.code(202).send({ jobId: result.job.jobId });
    if (result.status === 409) return reply.code(409).send({ error: "job_in_flight", jobId: result.job.jobId });
    return reply.code(result.status).send({ error: result.code, message: result.error });
  });

  app.get("/org/:orgId/notebook/:notebookId/backup/export/:jobId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, jobId } = request.params as { orgId: string; notebookId: string; jobId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const job = await getJob(orgId, notebookId, jobId) as (Awaited<ReturnType<typeof getJob>> & { artifactKey?: string });
    if (!job || job.type !== "backup.export" || job.createdBy !== user.uid) return reply.code(404).send({ error: "backup not found" });
    if (job.status !== "succeeded") return reply.code(409).send({ error: "backup is not ready" });
    const expiresAt = typeof job.result?.expiresAt === "string" ? job.result.expiresAt : "";
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) return reply.code(410).send({ error: "backup expired" });
    const prefix = `backup-jobs/${orgId}/${notebookId}/${jobId}/`;
    if (!job.artifactKey?.startsWith(prefix) || !await storage.exists(job.artifactKey)) return reply.code(404).send({ error: "backup not found" });
    return { url: await storage.getSignedUrl(job.artifactKey, "read", 5 * 60_000), expiresAt };
  });

  app.post("/org/:orgId/notebook/:notebookId/backup/import", {
    bodyLimit: 1100 * 1024 * 1024, config: { rawBody: true },
  }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);
    if (!jobDispatch.supports("backup.import")) return reply.code(503).send({ error: "job_dispatch_unavailable", message: "No worker configured for job type \"backup.import\"." });
    const limited = limitCompileOrJudgeJob(user.uid, { adminPlus: isOrgAdminPlus(role, user) });
    if (!limited.ok) return rateLimitReply(reply, limited);
    const body = request.body as Readable | undefined;
    if (!body || typeof body.pipe !== "function") return reply.code(400).send({ error: "expected backup archive" });
    const archiveKey = `backup-jobs/${orgId}/${notebookId}/imports/${randomUUID()}.zip`;
    try {
      const uploaded = await storage.putObjectStream(archiveKey, body, "application/zip");
      if (!uploaded.byteSize) throw Object.assign(new Error("empty backup archive"), { statusCode: 400 });
    } catch (error) {
      await storage.deleteObject(archiveKey).catch(() => undefined);
      throw error;
    }
    const result = await enqueueNotebookJob({
      orgId, notebookId, type: "backup.import", resourceKey: "notebook", createdBy: user.uid,
      payload: { archiveKey }, dispatch: jobDispatch,
    });
    if (result.ok) return reply.code(202).send({ jobId: result.job.jobId });
    await storage.deleteObject(archiveKey).catch(() => undefined);
    if (result.status === 409) return reply.code(409).send({ error: "job_in_flight", jobId: result.job.jobId });
    return reply.code(result.status).send({ error: result.code, message: result.error });
  });
}
