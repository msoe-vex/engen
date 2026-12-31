import { randomUUID } from "node:crypto";
import { Transform, type Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { MAX_UPLOAD_BYTES, compileExportsCollection, gcsKeys, parseBackupImportOptions, profilePath, type NotebookJob } from "@engineering-notebook/shared";
import { applyBackupImport, finishImportPreview, importDestination, storeImportedAsset, storeImportedContent, storeImportedPdf, type WorkerPreview } from "../backup/applyImport.js";
import { getDocumentStore } from "../db/documentStore.js";
import { requireInternalPreValidation } from "../http/internalAuth.js";
import { entryContentSchema, workerSchema } from "../http/validate.js";
import { checkBackupJobLease, finishBackupExport, finishBackupImport } from "../jobs/backupLease.js";
import { getJob } from "../jobs/jobStore.js";
import { assertWorkerCreatorAccess } from "../jobs/workerAccess.js";
import { claimWorkerJob, releaseWorkerLease, renewWorkerLease } from "../jobs/workerLease.js";
import { assertNotebookAccess } from "./orgHelpers.js";
import type { StoragePort } from "../storage/storagePort.js";

type Location = { orgId: string; notebookId: string; jobId: string };
type Leased = Location & { leaseId: string };

async function authorizedLease(where: Leased): Promise<NotebookJob | null> {
  const job = await checkBackupJobLease(where, where.leaseId);
  if (job) await assertWorkerCreatorAccess(where, job);
  return job;
}

async function authorizedImport(where: Leased): Promise<NotebookJob | null> {
  const job = await authorizedLease(where);
  if (!job || job.type !== "backup.import" || !job.createdBy) return null;
  const profile = await getDocumentStore().get(profilePath(job.createdBy));
  const isAdmin = profile?.platformRole === "service_admin" || job.createdBy === process.env.SERVICE_ADMIN_UID ||
    (process.env.NODE_ENV !== "production" && job.createdBy === "service-admin");
  await assertNotebookAccess({ uid: job.createdBy, ...(isAdmin ? { platformRole: "service_admin" as const } : {}) }, where.orgId, where.notebookId, { write: true });
  return job;
}

/** Only the apply phase may stage or publish data. */
async function authorizedApply(where: Leased): Promise<NotebookJob | null> {
  const job = await authorizedImport(where);
  return job?.payload?.phase === "apply" ? job : null;
}

const exportKey = (where: Leased) => `backup-jobs/${where.orgId}/${where.notebookId}/${where.jobId}/${where.leaseId}.zip`;
const importKey = (where: Location, job: NotebookJob | null) => {
  const key = typeof job?.payload?.archiveKey === "string" ? job.payload.archiveKey : "";
  return key.startsWith(`backup-jobs/${where.orgId}/${where.notebookId}/imports/`) ? key : "";
};

async function readBody(body: unknown): Promise<Buffer | null> {
  if (Buffer.isBuffer(body)) return body;
  if (!body || typeof (body as Readable).pipe !== "function") return null;
  const chunks: Buffer[] = [];
  for await (const chunk of body as Readable) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

const leaseFields = ["orgId", "notebookId", "jobId", "leaseId"] as const;
const bodySchema = workerSchema([...leaseFields], [...leaseFields, "status", "progress", "error"]);
const applySchema = {
  type: "object",
  required: [...leaseFields, "notebook", "members", "entries", "assetIdMap"],
  additionalProperties: false,
  properties: {
    orgId: { type: "string" }, notebookId: { type: "string" }, jobId: { type: "string" }, leaseId: { type: "string" },
    notebook: { type: "object" }, members: { type: "object" }, entries: { type: "object" }, assetIdMap: { type: "object" },
    scope: { enum: ["full", "entries", "settings"] }, copiedIds: { type: "array", items: { type: "string" } }, skipped: { type: "integer", minimum: 0 },
    publications: { type: "array", maxItems: 10, items: { type: "object" } },
  },
};

/** Internal worker contracts keep artifacts job-scoped and publish only after authorization. */
export async function registerInternalBackupRoutes(app: FastifyInstance, storage: StoragePort): Promise<void> {
  async function publishExport(where: Leased, key: string, byteSize: number) {
    try {
      if (!byteSize || byteSize > 1100 * 1024 * 1024 || !await authorizedLease(where)) throw Object.assign(new Error("Backup authorization or lease expired"), { statusCode: 409 });
      const expiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
      if (!await finishBackupExport(where, where.leaseId, { artifactKey: key, expiresAt })) throw Object.assign(new Error("Backup lease expired"), { statusCode: 409 });
      return { ok: true, byteSize, expiresAt };
    } catch (error) {
      await storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
  }

  /** Signed URL for moving a large file directly; `url: null` means send it through Core. */
  app.post("/internal/backup/transfer", { preValidation: requireInternalPreValidation, schema: { body: workerSchema([...leaseFields, "transfer"], [...leaseFields, "transfer"]) } }, async (request, reply) => {
    const body = request.body as Leased & { transfer: string };
    const sign = (key: string, action: "read" | "write", type?: string) => storage.getSignedUrl(key, action, 15 * 60_000, type);
    if (body.transfer === "read-archive") {
      const key = importKey(body, await authorizedImport(body));
      if (!key) return reply.code(404).send({ error: "backup not found" });
      return { url: storage.directTransfer ? await sign(key, "read") : null };
    }
    if (body.transfer === "write-pdf") {
      if (!await authorizedApply(body)) return reply.code(409).send({ error: "lease expired" });
      if (!storage.directTransfer) return { url: null };
      const id = randomUUID();
      return { id, url: await sign(gcsKeys.exportPdf(body.orgId, body.notebookId, id), "write", "application/pdf") };
    }
    const job = await authorizedLease(body);
    if (!job || job.type !== "backup.export") return reply.code(409).send({ error: "lease expired" });
    if (body.transfer === "write-archive") return { url: storage.directTransfer ? await sign(exportKey(body), "write", "application/zip") : null };
    if (body.transfer === "finish-archive" && storage.directTransfer) return publishExport(body, exportKey(body), (await storage.statObject(exportKey(body)))?.byteSize || 0);
    return reply.code(400).send({ error: "unknown transfer" });
  });

  app.post("/internal/backup/claim", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId", "jobId"], ["orgId", "notebookId", "jobId"]) } }, async (request, reply) => {
    const where = request.body as Location;
    const job = await getJob(where.orgId, where.notebookId, where.jobId);
    if (!job || (job.type !== "backup.export" && job.type !== "backup.import")) return reply.code(404).send({ error: "job not found" });
    if (["succeeded", "failed", "cancelled"].includes(job.status)) return { state: "finished" };
    await assertWorkerCreatorAccess(where, job);
    const result = await claimWorkerJob(where, job.type as "backup.export" | "backup.import");
    return reply.code(result.state === "busy" ? 409 : 200).send(result);
  });

  app.post("/internal/backup/progress", { preValidation: requireInternalPreValidation, schema: { body: bodySchema } }, async (request, reply) => {
    const body = request.body as Leased & { status?: string; progress?: number };
    const job = await authorizedLease(body);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    const ok = await renewWorkerLease(body, job.type as "backup.export" | "backup.import", body.leaseId, body.progress ?? 0, body.status || "Preparing backup…");
    return reply.code(ok ? 200 : 409).send(ok ? { ok: true } : { error: "lease expired" });
  });

  app.get("/internal/backup/publications", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) } }, async (request, reply) => {
    const where = request.query as Leased;
    if (!await authorizedLease(where)) return reply.code(409).send({ error: "lease expired" });
    const rows = await getDocumentStore().query(compileExportsCollection(where.orgId, where.notebookId));
    return { publications: rows.filter((row) => !row.deletedAt).map((row) => ({
      id: String(row.id), label: typeof row.label === "string" ? row.label : undefined,
      createdAt: String(row.createdAt || ""), gcsPath: gcsKeys.exportPdf(where.orgId, where.notebookId, String(row.id)),
    })) };
  });

  app.put("/internal/backup/archive", {
    preValidation: requireInternalPreValidation, bodyLimit: 1100 * 1024 * 1024, config: { rawBody: true },
    schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) },
  }, async (request, reply) => {
    const where = request.query as Leased;
    const job = await authorizedLease(where);
    if (!job || job.type !== "backup.export") return reply.code(409).send({ error: "lease expired" });
    const body = request.body as Readable | undefined;
    if (!body || typeof body.pipe !== "function") return reply.code(400).send({ error: "expected archive stream" });
    const key = exportKey(where);
    let first = Buffer.alloc(0);
    const check = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (first.length < 4) first = Buffer.concat([first, chunk.subarray(0, 4 - first.length)]);
        callback(null, chunk);
      },
      flush(callback) { callback(first.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ? null : new Error("Invalid backup archive")); },
    });
    body.on("error", (error) => check.destroy(error));
    let uploaded;
    try { uploaded = await storage.putObjectStream(key, body.pipe(check), "application/zip"); }
    catch (error) {
      await storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return publishExport(where, key, uploaded.byteSize);
  });

  app.get("/internal/backup/import/archive", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) } }, async (request, reply) => {
    const where = request.query as Leased;
    const job = await authorizedImport(where);
    const key = importKey(where, job);
    if (!key) return reply.code(404).send({ error: "backup not found" });
    const bytes = await storage.getObject(key);
    if (!bytes) return reply.code(404).send({ error: "backup not found" });
    return reply.type("application/zip").send(bytes);
  });

  app.put("/internal/backup/import/asset", {
    preValidation: requireInternalPreValidation, bodyLimit: 64 * 1024 * 1024, config: { rawBody: true },
    schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) },
  }, async (request, reply) => {
    const where = request.query as Leased;
    const job = await authorizedApply(where);
    if (!job?.createdBy) return reply.code(409).send({ error: "lease expired" });
    const bytes = await readBody(request.body);
    if (!bytes) return reply.code(400).send({ error: "expected asset bytes" });
    if (!bytes.byteLength || bytes.byteLength > 64 * 1024 * 1024) return reply.code(400).send({ error: "invalid asset size" });
    const contentType = typeof request.headers["content-type"] === "string" ? request.headers["content-type"].split(";")[0].trim() : "application/octet-stream";
    return { id: await storeImportedAsset({ orgId: where.orgId, notebookId: where.notebookId, contentType, bytes, storage }) };
  });

  app.put("/internal/backup/import/pdf", {
    preValidation: requireInternalPreValidation, bodyLimit: MAX_UPLOAD_BYTES, config: { rawBody: true },
    schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) },
  }, async (request, reply) => {
    const where = request.query as Leased;
    if (!await authorizedApply(where)) return reply.code(409).send({ error: "lease expired" });
    const bytes = await readBody(request.body);
    if (!bytes) return reply.code(400).send({ error: "expected PDF bytes" });
    return { id: await storeImportedPdf({ orgId: where.orgId, notebookId: where.notebookId, bytes, storage }) };
  });

  app.post("/internal/backup/import/preview", { preValidation: requireInternalPreValidation, schema: { body: workerSchema([...leaseFields, "result"], [...leaseFields, "result"]) } }, async (request, reply) => {
    const body = request.body as Leased & { result: WorkerPreview };
    const job = await authorizedImport(body);
    if (job?.payload?.phase !== "preview") return reply.code(409).send({ error: "lease expired" });
    if (!await finishImportPreview({ ...body, preview: body.result, storage })) return reply.code(409).send({ error: "lease expired" });
    return { ok: true };
  });

  app.get("/internal/backup/import/destination", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema([...leaseFields], [...leaseFields]) } }, async (request, reply) => {
    const where = request.query as Leased;
    const job = await authorizedApply(where);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    return importDestination(where.orgId, where.notebookId, storage, parseBackupImportOptions(job.payload.options).publicationIds.length > 0);
  });

  // Applying also finishes the job, in the same transaction.
  app.post("/internal/backup/import/apply", { preValidation: requireInternalPreValidation, schema: { body: applySchema } }, async (request, reply) => {
    const body = request.body as Leased & Omit<Parameters<typeof applyBackupImport>[0], "options" | "createdBy" | "storage">;
    const job = await authorizedApply(body);
    if (!job?.createdBy) return reply.code(409).send({ error: "lease expired" });
    if (!await applyBackupImport({ ...body, options: parseBackupImportOptions(job.payload.options), createdBy: job.createdBy, storage })) {
      return reply.code(409).send({ error: "lease expired" });
    }
    const key = importKey(body, job);
    if (key) await storage.deleteObject(key).catch(() => undefined);
    return { ok: true };
  });

  app.put("/internal/backup/import/content", {
    preValidation: requireInternalPreValidation,
    schema: { querystring: workerSchema([...leaseFields, "entryId"], [...leaseFields, "entryId"]), body: entryContentSchema },
  }, async (request, reply) => {
    const where = request.query as Leased & { entryId: string };
    if (!await authorizedApply(where)) return reply.code(409).send({ error: "lease expired" });
    await storeImportedContent({ ...where, document: request.body, storage });
    return { ok: true };
  });

  app.post("/internal/backup/failed", { preValidation: requireInternalPreValidation, schema: { body: bodySchema } }, async (request, reply) => {
    const body = request.body as Leased & { status?: string; error?: string };
    const job = await checkBackupJobLease(body, body.leaseId);
    if (!job) return reply.code(409).send({ error: "lease expired" });
    if (body.status === "retry") {
      const ok = await releaseWorkerLease(body, job.type as "backup.export" | "backup.import", body.leaseId);
      return reply.code(ok ? 200 : 409).send(ok ? { ok: true } : { error: "lease expired" });
    }
    const ok = job.type === "backup.import"
      ? await finishBackupImport(body, body.leaseId, { error: body.error || "Backup import failed" })
      : await finishBackupExport(body, body.leaseId, { error: body.error || "Backup failed" });
    const key = importKey(body, job);
    if (ok && key) await storage.deleteObject(key).catch(() => undefined);
    return reply.code(ok ? 200 : 409).send(ok ? { ok: true } : { error: "lease expired" });
  });
}
