import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { MAX_BACKUP_BYTES, jobPath, parseBackupExportOptions, parseBackupImportOptions } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { getUser } from "../http/authPlugin.js";
import { checkRateLimit, limitCompileOrJudgeJob, rateLimitReply } from "../http/rateLimit.js";
import { backupExportSchema, backupImportSchema, backupPreviewSchema, backupUploadSchema } from "../http/validate.js";
import { enqueueNotebookJob, type EnqueueNotebookJobResult } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import { isOrgAdminPlus } from "../rbac.js";
import { MemoryStorage, type StoragePort } from "../storage/storagePort.js";
import { assertNotebookAccess, assertNotebookWritable, jobDispatch } from "./orgHelpers.js";

const base = "/org/:orgId/notebook/:notebookId/backup";
const userKey = (uid: string) => `user_${createHash("sha256").update(uid).digest("hex")}`;
const uploadKey = (orgId: string, notebookId: string, uid: string, uploadId: string) => `backup-jobs/${orgId}/${notebookId}/imports/${userKey(uid)}/${uploadId}.zip`;
const unavailable = (reply: FastifyReply) => reply.code(503).send({ error: "Import and export are unavailable right now. Try again later.", code: "job_dispatch_unavailable" });

function enqueueReply(reply: FastifyReply, result: EnqueueNotebookJobResult) {
  if (result.ok) return reply.code(202).send({ jobId: result.job.jobId });
  if (result.status === 409) return reply.code(409).send({ error: "Another import or export is already running. Wait for it to finish.", code: "job_in_flight", jobId: result.job.jobId });
  return reply.code(result.status).send({ error: result.error, code: result.code });
}

function parseOptions<T>(parse: (value: unknown) => T, value: unknown): T {
  try { return parse(value); }
  catch (error) { throw Object.assign(error as Error, { statusCode: 400 }); }
}

export async function registerBackupRoutes(app: FastifyInstance, storage: StoragePort): Promise<void> {
  async function importer(request: FastifyRequest) {
    const user = getUser(request);
    const { orgId, notebookId, jobId, uploadId } = request.params as { orgId: string; notebookId: string; jobId: string; uploadId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);
    return { user, orgId, notebookId, jobId, uploadId, role };
  }
  async function ownPreview(request: FastifyRequest) {
    const ctx = await importer(request);
    const job = await getJob(ctx.orgId, ctx.notebookId, ctx.jobId);
    const archiveKey = typeof job?.payload?.archiveKey === "string" ? job.payload.archiveKey : "";
    if (!job || job.type !== "backup.import" || job.payload?.phase !== "preview" || job.createdBy !== ctx.user.uid || job.status !== "succeeded" || !archiveKey) {
      throw Object.assign(new Error("import not found"), { statusCode: 404 });
    }
    return { ...ctx, archiveKey };
  }
  /** Each preview can be applied or discarded once. */
  const consume = (path: string) => getDocumentStore().runTransaction(async (tx) => {
    const job = await tx.get(path);
    if (!job || job.consumed) return false;
    tx.set(path, { consumed: true }, { merge: true });
    return true;
  });

  app.post("/org/:orgId/notebook/:notebookId/backup/export", { schema: { body: backupExportSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookAccess(user, orgId, notebookId);
    const payload = parseOptions(parseBackupExportOptions, request.body);
    if (!jobDispatch.supports("backup.export")) return unavailable(reply);
    const limited = limitCompileOrJudgeJob(user.uid, { adminPlus: isOrgAdminPlus(role, user) });
    if (!limited.ok) return rateLimitReply(reply, limited);
    return enqueueReply(reply, await enqueueNotebookJob({ orgId, notebookId, type: "backup.export", resourceKey: userKey(user.uid), payload, createdBy: user.uid, dispatch: jobDispatch }));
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

  app.post(`${base}/import/upload`, { schema: { body: backupUploadSchema } }, async (request, reply) => {
    const { user, orgId, notebookId } = await importer(request);
    if (!jobDispatch.supports("backup.import")) return unavailable(reply);
    const limited = checkRateLimit(`backup-upload:uid:${user.uid}`, { windowMs: 60_000, max: 5 });
    if (!limited.ok) return rateLimitReply(reply, limited);
    const uploadId = randomUUID();
    const requiredHeaders = { "content-type": "application/zip" };
    if (storage instanceof MemoryStorage) {
      return { uploadId, uploadUrl: `/org/${orgId}/notebook/${notebookId}/backup/import/upload/${uploadId}`, uploadMethod: "PUT", requiredHeaders };
    }
    const uploadUrl = await storage.getSignedUrl(uploadKey(orgId, notebookId, user.uid, uploadId), "write", 30 * 60_000, "application/zip");
    return { uploadId, uploadUrl, uploadMethod: uploadUrl.includes("/upload/storage/v1/") ? "POST" : "PUT", requiredHeaders };
  });

  app.put("/org/:orgId/notebook/:notebookId/backup/import/upload/:uploadId", {
    bodyLimit: MAX_BACKUP_BYTES, config: { rawBody: true },
  }, async (request, reply) => {
    const { user, orgId, notebookId, uploadId } = await importer(request);
    if (!(storage instanceof MemoryStorage)) return reply.code(403).send({ error: "direct upload required" });
    const body = request.body as Readable | undefined;
    if (!body || typeof body.pipe !== "function") return reply.code(400).send({ error: "expected backup archive" });
    await storage.putObjectStream(uploadKey(orgId, notebookId, user.uid, uploadId), body, "application/zip");
    return { ok: true };
  });

  app.post(`${base}/import`, { schema: { body: backupPreviewSchema } }, async (request, reply) => {
    const { user, orgId, notebookId, role } = await importer(request);
    if (!jobDispatch.supports("backup.import")) return unavailable(reply);
    const archiveKey = uploadKey(orgId, notebookId, user.uid, (request.body as { uploadId: string }).uploadId);
    const stat = await storage.statObject(archiveKey);
    if (!stat) return reply.code(400).send({ error: "The upload did not finish. Try again." });
    if (!stat.byteSize || stat.byteSize > MAX_BACKUP_BYTES) {
      await storage.deleteObject(archiveKey).catch(() => undefined);
      return reply.code(400).send({ error: "Choose a ZIP file up to 1 GiB." });
    }
    const limited = limitCompileOrJudgeJob(user.uid, { adminPlus: isOrgAdminPlus(role, user) });
    if (!limited.ok) {
      await storage.deleteObject(archiveKey).catch(() => undefined);
      return rateLimitReply(reply, limited);
    }
    const result = await enqueueNotebookJob({
      orgId, notebookId, type: "backup.import", resourceKey: `preview_${userKey(user.uid)}`, createdBy: user.uid,
      payload: { archiveKey, phase: "preview" }, dispatch: jobDispatch,
    });
    if (!result.ok) await storage.deleteObject(archiveKey).catch(() => undefined);
    return enqueueReply(reply, result);
  });

  app.post(`${base}/import/:jobId/apply`, { schema: { body: backupImportSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const { user, orgId, notebookId, jobId, archiveKey } = await ownPreview(request);
    const options = parseOptions(parseBackupImportOptions, request.body);
    const path = jobPath(orgId, notebookId, jobId);
    if (!await consume(path)) return reply.code(409).send({ error: "This import was already started or cancelled." });
    const result = await enqueueNotebookJob({
      orgId, notebookId, type: "backup.import", resourceKey: "notebook", createdBy: user.uid,
      payload: { archiveKey, phase: "apply", options }, dispatch: jobDispatch,
    });
    if (!result.ok) await getDocumentStore().update(path, { consumed: false });
    return enqueueReply(reply, result);
  });

  app.delete(`${base}/import/:jobId`, async (request) => {
    const { orgId, notebookId, jobId, archiveKey } = await ownPreview(request);
    if (await consume(jobPath(orgId, notebookId, jobId))) await storage.deleteObject(archiveKey).catch(() => undefined);
    return { ok: true };
  });
}
