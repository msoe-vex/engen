import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPILE_SETTINGS, assetPath, compileExportPath, compileExportsCollection, entriesCollection, entryPath, gcsKeys, jobPath, notebookPath, type DocumentData } from "@engineering-notebook/shared";
import type { AuthPort } from "../src/auth/authPort.js";
import { setDocumentStore, type CoreDocumentStore, type DocumentTransaction } from "../src/db/documentStore.js";
import { createAuthGuard } from "../src/http/authPlugin.js";
import { registerBinaryParsers } from "../src/http/binaryParser.js";
import { resetRateLimitBucketsForTests } from "../src/http/rateLimit.js";
import { registerRequestValidation } from "../src/http/validate.js";
import type { EnqueueJobInput } from "../src/jobs/jobDispatchPort.js";
import { registerBackupRoutes } from "../src/routes/backup.js";
import { registerExportsRoutes } from "../src/routes/exports.js";
import { registerInternalBackupRoutes } from "../src/routes/internalBackup.js";
import { registerInternalCompileRoutes } from "../src/routes/internalCompile.js";
import { registerInternalJobRoutes } from "../src/routes/internalJobs.js";
import { registerInternalServiceRoutes } from "../src/routes/internalService.js";
import { jobDispatch } from "../src/routes/orgHelpers.js";
import { MemoryStorage, type StoragePort } from "../src/storage/storagePort.js";
import { runHttpBackupJob } from "../../backup/src/httpJob.js";

class Store implements CoreDocumentStore {
  data = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (tx: DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }
  async get(path: string) { return this.data.get(path) || null; }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) { this.data.set(path, JSON.parse(JSON.stringify({ ...(opts?.merge ? this.data.get(path) : {}), ...data }))); }
  async update(path: string, data: DocumentData) { await this.set(path, data, { merge: true }); }
  async delete(path: string) { this.data.delete(path); }
  async query(collection: string) {
    return [...this.data].filter(([key]) => key.startsWith(`${collection}/`) && !key.slice(collection.length + 1).includes("/"))
      .map(([key, value]) => ({ ...value, id: key.slice(collection.length + 1) }));
  }
  async batch() { throw new Error("not used"); }
}

afterEach(() => { setDocumentStore(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); delete (jobDispatch as { usesOutbox?: boolean }).usesOutbox; });

const headers = { authorization: "Bearer tok" };
const pdf = Buffer.from("%PDF-1.7 saved %%EOF");

async function setup(direct: boolean) {
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "secret");
  const store = new Store();
  const memory = new MemoryStorage();
  setDocumentStore(store);
  const queue: EnqueueJobInput[] = [];
  Object.assign(jobDispatch, { usesOutbox: true });
  vi.spyOn(jobDispatch, "supports").mockReturnValue(true);
  vi.spyOn(jobDispatch, "enqueue").mockImplementation(async (job) => { queue.push(job); });

  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } }, bodyLimit: 64 * 1024 * 1024 });
  registerRequestValidation(app);
  registerBinaryParsers(app, 64 * 1024 * 1024);
  let origin = "";
  const signed: string[] = [], keys: string[] = [];
  // Stand-in for Cloud Storage signed URLs.
  const storage: StoragePort = !direct ? memory : Object.assign(Object.create(memory), {
    directTransfer: true,
    getSignedUrl: async (key: string, action: string) => { signed.push(action); return `${origin}/signed/${keys.push(key) - 1}`; },
  });
  app.get("/signed/:key", async (request, reply) => {
    const bytes = await memory.getObject(keys[Number((request.params as { key: string }).key)]);
    return bytes ? reply.type("application/octet-stream").send(bytes) : reply.code(404).send();
  });
  app.put("/signed/:key", { config: { rawBody: true } }, async (request) => {
    await memory.putObjectStream(keys[Number((request.params as { key: string }).key)], request.body as NodeJS.ReadableStream as never, String(request.headers["content-type"]));
    return {};
  });
  const auth = { verifySession: async () => ({ uid: "u", email: "u@example.com", grants: {}, emailVerified: true }) } as unknown as AuthPort;
  const notifications = { send: async () => {} };
  await registerInternalJobRoutes(app, null, jobDispatch);
  await registerInternalCompileRoutes(app, storage);
  await registerInternalBackupRoutes(app, storage);
  await registerInternalServiceRoutes(app, auth, storage, notifications);
  await app.register(async (scoped) => {
    scoped.addHook("preHandler", createAuthGuard(auth));
    await registerBackupRoutes(scoped, storage);
    await registerExportsRoutes(scoped, storage, notifications);
  });
  origin = await app.listen({ port: 0, host: "127.0.0.1" });
  vi.stubEnv("CORE_API_URL", origin);

  await store.set("org/o", { name: "Org" });
  await store.set("org/o/member/u", { uid: "u", role: "owner" });
  await store.set(notebookPath("o", "src"), { name: "Source", title: "Source title", folders: {}, phases: {}, compileSettings: { ...DEFAULT_COMPILE_SETTINGS, pageSize: "letter" }, updatedAt: "2026-01-01" });
  await store.set(notebookPath("o", "dst"), { name: "Dest", title: "Dest title", folders: {}, phases: {}, updatedAt: "2026-01-01" });
  const assetId = randomUUID();
  await store.set(assetPath("o", "src", assetId), { contentType: "image/png", gcsPath: gcsKeys.asset("o", "src", assetId) });
  await memory.putObject(gcsKeys.asset("o", "src", assetId), Buffer.from("png"));
  const docs: Record<string, unknown> = {
    a: { type: "doc", content: [{ type: "image", attrs: { id: assetId, filePath: `cloud:${assetId}` } }] },
    b: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "see", marks: [{ type: "link", attrs: { href: `#${assetId}`, resourceId: assetId, entryId: "a" } }] }] }] },
  };
  for (const [id, doc] of Object.entries(docs)) {
    await store.set(entryPath("o", "src", id), { title: id, authors: [], phase: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", date: "2026-01-01", folderId: null, order: 0, assetIds: id === "a" ? [assetId] : [] });
    await memory.putObject(gcsKeys.tipTap("o", "src", id), JSON.stringify(doc));
  }
  await store.set(compileExportPath("o", "src", "v1"), { createdAt: "2026-01-01T00:00:00Z", label: "Saved", byteSize: pdf.length });
  await memory.putObject(gcsKeys.exportPdf("o", "src", "v1"), pdf);

  const post = (url: string, payload: object = {}) => { resetRateLimitBucketsForTests(); return app.inject({ method: "POST", url: `/org/o/notebook/${url}`, headers, payload }); };
  const run = async (response: Awaited<ReturnType<typeof post>>) => {
    expect(response.statusCode, response.body).toBe(202);
    const job = queue.shift()!;
    await runHttpBackupJob({ version: 1, jobId: job.jobId, orgId: job.orgId, notebookId: job.notebookId, type: job.type });
    const done = await store.get(jobPath("o", job.notebookId, job.jobId)) as Record<string, any>;
    expect(done.error).toBeUndefined();
    return done;
  };
  const exportZip = async (options: object = {}) => (await memory.getObject((await run(await post("src/backup/export", options))).artifactKey))!;
  const preview = async (zip: Buffer, target = "dst") => {
    const upload = (await post(`${target}/backup/import/upload`, { byteSize: zip.length })).json();
    const put = await fetch(upload.uploadUrl.startsWith("/") ? origin + upload.uploadUrl : upload.uploadUrl, { method: upload.uploadMethod, headers: { ...headers, ...upload.requiredHeaders }, body: new Uint8Array(zip) });
    expect(put.status).toBe(200);
    return run(await post(`${target}/backup/import`, { uploadId: upload.uploadId }));
  };
  const apply = async (job: Record<string, any>, options: object = {}) => (await run(await post(`${job.notebookId}/backup/import/${job.jobId}/apply`, options))).result;
  const content = async (entry: DocumentData) => JSON.parse(String(await memory.getObject(String(entry.tipTapGcsPath))));
  return { app, store, memory, signed, post, exportZip, preview, apply, content };
}

describe("backup flow through Core and the worker", () => {
  it.each([false, true])("exports, previews, and imports (direct transfer: %s)", async (direct) => {
    const t = await setup(direct);
    try {
      const zip = await t.exportZip();
      const first = await t.preview(zip);
      expect(first.result).toMatchObject({ name: "Source", entryCount: 2, assetCount: 1, conflictCount: 0, hasLayout: true, freePublicationSlots: 10, publications: [{ id: "v1", duplicate: false }] });
      expect(await t.store.query(entriesCollection("o", "dst"))).toEqual([]);

      expect(await t.apply(first, { publicationIds: ["v1"] })).toMatchObject({ added: 2, publications: 1 });
      expect((await t.post(`dst/backup/import/${first.jobId}/apply`)).statusCode).toBe(409);
      expect(await t.memory.exists(first.payload.archiveKey)).toBe(false);
      const dest = await t.store.get(notebookPath("o", "dst"));
      expect(dest).toMatchObject({ name: "Source", compileSettings: { pageSize: "letter" } });
      expect(dest?.latestExportId).toBeUndefined();
      expect(await t.store.query(compileExportsCollection("o", "dst"))).toMatchObject([{ imported: true, label: "Saved" }]);

      const second = await t.preview(zip);
      expect(second.result).toMatchObject({ conflictCount: 2, freePublicationSlots: 9, publications: [{ duplicate: true }] });
      expect(await t.apply(second, { publicationIds: ["v1"] })).toMatchObject({ copied: 2, publications: 0 });
      const rows = await t.store.query(entriesCollection("o", "dst"));
      const copyA = rows.find((row) => row.title === "a (copy)")!;
      const copyB = rows.find((row) => row.title === "b (copy)")!;
      const image = (await t.content(copyA)).content[0].attrs;
      expect((await t.content(copyB)).content[0].content[0].marks[0].attrs).toEqual({ href: `#${image.id}`, resourceId: image.id, entryId: copyA.id });
      if (direct) expect(t.signed).toEqual(expect.arrayContaining(["read", "write"]));
    } finally { await t.app.close(); }
  }, 20000);

  it("skips, replaces, discards, and fences stale editors", async () => {
    const t = await setup(false);
    try {
      const zip = await t.exportZip({ scope: "entries", entryIds: ["a"] });
      expect(await t.apply(await t.preview(zip, "src"), { conflict: "skip" })).toMatchObject({ skipped: 1, added: 0 });

      const dropped = await t.preview(zip, "src");
      expect((await t.app.inject({ method: "DELETE", url: `/org/o/notebook/src/backup/import/${dropped.jobId}`, headers })).statusCode).toBe(200);
      expect(await t.memory.exists(dropped.payload.archiveKey)).toBe(false);

      await t.store.update(entryPath("o", "src", "a"), { deletedAt: "2026-02-01" });
      const again = await t.preview(zip, "src");
      expect(again.result).toMatchObject({ scope: "entries", trashedConflictCount: 1 });
      expect(await t.apply(again, { conflict: "replace" })).toMatchObject({ replaced: 1 });
      const generation = String((await t.store.get(entryPath("o", "src", "a")))?.contentGeneration);

      const internal = { "x-internal-secret": "secret" };
      const load = (query = "") => t.app.inject({ method: "GET", url: `/internal/collab/yjs?orgId=o&notebookId=src&entryId=a${query}`, headers: internal });
      expect((await load()).statusCode).toBe(410);
      expect((await load(`&generation=${generation}`)).statusCode).toBe(404);
      const { token } = (await t.app.inject({ method: "POST", url: "/internal/collab/lease", headers: internal, payload: { ownerId: randomUUID() } })).json();
      const flush = (extra: object) => t.app.inject({ method: "POST", url: "/internal/collab/flush", headers: internal, payload: { orgId: "o", notebookId: "src", entryId: "a", leaseToken: token, sequence: 1, yjsBase64: "AAAA", ...extra } });
      expect((await flush({})).statusCode).toBe(410);
      expect((await flush({ generation })).statusCode).toBe(200);

      expect((await t.post("src/jobs", { type: "backup.import", payload: { archiveKey: "x" } })).statusCode).toBe(400);
      expect((await t.post("src/backup/export", { scope: "entries" })).statusCode).toBe(400);
      await t.store.update(notebookPath("o", "src"), { archivedAt: "2026-02-01" });
      expect((await t.exportZip({ scope: "settings" })).length).toBeGreaterThan(0);
    } finally { await t.app.close(); }
  }, 20000);
});
