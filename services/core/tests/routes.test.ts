import Fastify from "fastify";
import cors from "@fastify/cors";
import { createHash, randomUUID } from "node:crypto";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DEFAULT_COMPILE_SETTINGS, gcsKeys, type DocumentBatchOp, type DocumentData, type DocumentQueryOpts, type DocumentStore } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { MemoryStorage } from "../src/storage/storagePort.js";
import { createAuthGuard } from "../src/http/authPlugin.js";
import type { AuthPort, SessionUser } from "../src/auth/authPort.js";
import { registerUserRoutes } from "../src/routes/user.js";
import { registerAdminRoutes } from "../src/routes/admin.js";
import { registerOrgRoutes } from "../src/routes/org.js";
import { registerJudgeInternalRoutes, registerJudgeUserRoutes } from "../src/routes/judge.js";
import { registerInternalMetadataRoutes } from "../src/routes/internalMetadata.js";
import { registerInternalCompileRoutes } from "../src/routes/internalCompile.js";
import { registerInternalJobRoutes } from "../src/routes/internalJobs.js";
import { registerInternalServiceRoutes } from "../src/routes/internalService.js";
import { registerPublicRoutes } from "../src/routes/public.js";
import { registerAiRoutes, registerInternalAiRoutes } from "../src/routes/ai.js";
import { registerBinaryParsers } from "../src/http/binaryParser.js";
import { recordCompilePreview } from "../src/compile/recordCompileExport.js";
import { subscribeNotebookEvents } from "../src/realtime/notebookEvents.js";
import { createNotificationPort } from "../src/notifications/notificationPort.js";
import { createUnsubscribeToken, getEmailPreferences, registerUnsubscribeRoutes, setEmailPreference } from "../src/notifications/emailPreferences.js";
import { resolveNotificationTemplate } from "../src/notifications/templates.js";
import { registerRequestValidation } from "../src/http/validate.js";
import { claimWorkerJob } from "../src/jobs/workerLease.js";
import { resetRateLimitBucketsForTests } from "../src/http/rateLimit.js";

class MemoryDocStore implements DocumentStore {
  docs = new Map<string, DocumentData>();
  private transactionQueue: Promise<void> = Promise.resolve();

  async runTransaction<T>(callback: (transaction: import("../src/db/documentStore.js").DocumentTransaction) => Promise<T>): Promise<T> {
    const previous = this.transactionQueue;
    let release!: () => void;
    this.transactionQueue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); } finally { release(); }
  }

  async get(path: string): Promise<DocumentData | null> {
    const d = this.docs.get(path);
    return d ? { ...d } : null;
  }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) {
    const prev = opts?.merge ? this.docs.get(path) ?? {} : {};
    this.docs.set(path, { ...prev, ...data });
  }
  async update(path: string, data: DocumentData) {
    const prev = this.docs.get(path) ?? {};
    this.docs.set(path, { ...prev, ...data });
  }
  async delete(path: string) {
    this.docs.delete(path);
  }
  async query(collectionPath: string, opts?: DocumentQueryOpts): Promise<DocumentData[]> {
    const prefix = `${collectionPath}/`;
    const out: DocumentData[] = [];
    for (const [k, v] of this.docs.entries()) {
      if (!k.startsWith(prefix)) continue;
      const id = k.slice(prefix.length);
      if (id.includes("/")) continue;
      let match = true;
      for (const w of opts?.where ?? []) {
        if (w.op === "==" && v[w.field] !== w.value) match = false;
        if (w.op === "<=" && !(String(v[w.field]) <= String(w.value))) match = false;
      }
      if (match) out.push({ id, ...v });
    }
    return opts?.limit ? out.slice(0, opts.limit) : out;
  }
  async count(collectionPath: string): Promise<number> {
    return (await this.query(collectionPath)).length;
  }
  async batch(ops: DocumentBatchOp[]) {
    for (const op of ops) {
      if (op.op === "delete") this.docs.delete(op.path);
      else if (op.op === "set") await this.set(op.path, op.data, { merge: op.merge });
      else if (op.op === "update") await this.update(op.path, op.data);
    }
  }
}

function makeAuth(users: Record<string, SessionUser>): AuthPort {
  return {
    async verifySession(token: string) {
      const u = users[token];
      if (!u) throw new Error("Unauthorized");
      return u;
    },
  };
}

describe("Core API routes", () => {
  it("returns judge credentials only to an authorized current lease", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const where = { orgId: "o1", notebookId: "n1", jobId: "j1" };
    const path = "org/o1/notebook/n1/job/j1";
    await store.set(path, { ...where, type: "judge", status: "queued", resourceKey: "notebook", createdBy: "u1", credentialExpiresAtMs: Date.now() + 60_000 });
    const lease = await claimWorkerJob(where, "judge");
    if (lease.state !== "claimed") throw new Error("expected claim");
    const get = vi.fn(async () => ({ provider: "openai", apiKey: "private-key", model: "model" }));
    const credentials = { put: vi.fn(), get, delete: vi.fn() };
    const internal = Fastify();
    registerRequestValidation(internal);
    const dispatch = { usesOutbox: true, supports: () => true, enqueue: vi.fn() };
    await registerInternalJobRoutes(internal, credentials, dispatch);
    const headers = { "x-internal-secret": "test-internal-secret" };
    const request = (leaseId: string, authenticated = true) => internal.inject({ method: "POST", url: "/internal/jobs/credentials", headers: authenticated ? headers : {}, payload: { ...where, leaseId } });
    try {
      expect((await request(lease.leaseId, false)).statusCode).toBe(403);
      expect((await request("wrong")).statusCode).toBe(409);
      const response = await request(lease.leaseId);
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json().credential.apiKey).toBe("private-key");
      expect(get).toHaveBeenCalledTimes(1);
      await store.update(path, { credentialExpiresAtMs: Date.now() - 1 });
      expect((await request(lease.leaseId)).statusCode).toBe(410);
      await store.update(path, { credentialExpiresAtMs: Date.now() + 60_000 });
      await store.delete("org/o1/member/u1");
      expect((await request(lease.leaseId)).statusCode).toBe(403);
      expect(get).toHaveBeenCalledTimes(1);
      await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
      get.mockImplementationOnce(async () => {
        await store.delete("org/o1/member/u1");
        return { provider: "openai", apiKey: "private-key", model: "model" };
      });
      const revoked = await request(lease.leaseId);
      expect(revoked.statusCode).toBe(403);
      expect(revoked.body).not.toContain("private-key");
    } finally { await internal.close(); vi.unstubAllEnvs(); }
  });
  it("authenticates worker claims and restricts concurrent or expired leases", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const identity = { orgId: "o1", notebookId: "n1", jobId: "j1", type: "judge" };
    const path = "org/o1/notebook/n1/job/j1";
    await store.set(path, { ...identity, status: "queued", resourceKey: "notebook", createdBy: "u1", payload: { inference: "vertex" } });
    const internal = Fastify();
    registerRequestValidation(internal);
    await registerInternalJobRoutes(internal, null, { usesOutbox: true, supports: () => true, enqueue: vi.fn() });
    const headers = { "x-internal-secret": "test-internal-secret" };
    const send = (url: string, payload: unknown, authenticated = true) => internal.inject({ method: "POST", url, headers: authenticated ? headers : {}, payload });
    try {
      expect((await send("/internal/jobs/claim", identity, false)).statusCode).toBe(403);
      expect((await send("/internal/jobs/claim", { ...identity, type: "compile" })).statusCode).toBe(404);
      const claim = await send("/internal/jobs/claim", identity);
      expect(claim.statusCode).toBe(200);
      expect(claim.json()).toMatchObject({ state: "claimed", payload: { inference: "vertex" } });
      const leaseId = claim.json().leaseId as string;
      expect((await send("/internal/jobs/claim", identity)).statusCode).toBe(409);
      expect((await send("/internal/jobs/heartbeat", { ...identity, leaseId, progress: 25 })).statusCode).toBe(200);
      expect((await send("/internal/jobs/heartbeat", { ...identity, leaseId })).statusCode).toBe(200);
      expect((await store.get(path))?.progress).toBe(25);
      expect((await send("/internal/jobs/retry", { ...identity, leaseId: "wrong" })).statusCode).toBe(409);
      expect((await send("/internal/jobs/retry", { ...identity, leaseId })).statusCode).toBe(200);
      const retryClaim = await send("/internal/jobs/claim", identity);
      expect(retryClaim.statusCode).toBe(200);
      const newLease = retryClaim.json().leaseId as string;
      await store.update(path, { leaseExpiresAt: Date.now() - 1 });
      expect((await send("/internal/jobs/heartbeat", { ...identity, leaseId: newLease })).statusCode).toBe(409);
      await store.delete("org/o1/member/u1");
      expect((await send("/internal/jobs/claim", identity)).statusCode).toBe(403);
    } finally { await internal.close(); vi.unstubAllEnvs(); }
  });
  it("accepts judge results only from the current worker lease", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const where = { orgId: "o1", notebookId: "n1", jobId: "j1" };
    await store.set("org/o1/notebook/n1/job/j1", { ...where, type: "judge", status: "queued", resourceKey: "rubric", createdBy: "u1", payload: { phase: "score", judgmentId: "score1" } });
    await store.set("org/o1/notebook/n1/jobLock/judge__rubric", { jobId: "j1" });
    await store.set("org/o1/notebook/n1/judgment/score1", { rubricId: "r1", status: "running", totalPoints: 0 });
    const lease = await claimWorkerJob(where, "judge");
    if (lease.state !== "claimed") throw new Error("expected claim");
    const internal = Fastify();
    registerRequestValidation(internal);
    await registerInternalJobRoutes(internal, null, { usesOutbox: true, supports: () => true, enqueue: vi.fn() });
    const send = (leaseId: string) => internal.inject({ method: "POST", url: "/internal/jobs/judge-result", headers: { "x-internal-secret": "test-internal-secret" }, payload: { ...where, leaseId, judgmentId: "score1", result: { totalPoints: 7 } } });
    try {
      expect((await send("wrong")).statusCode).toBe(409);
      expect((await internal.inject({ method: "POST", url: "/internal/jobs/judge-result", headers: { "x-internal-secret": "test-internal-secret" }, payload: { ...where, leaseId: lease.leaseId, judgmentId: "score1", result: { deletedAt: "now" } } })).statusCode).toBe(400);
      expect((await store.get("org/o1/notebook/n1/judgment/score1"))?.totalPoints).toBe(0);
      expect((await send(lease.leaseId)).statusCode).toBe(200);
      expect((await store.get("org/o1/notebook/n1/judgment/score1"))?.totalPoints).toBe(7);
      expect((await send(lease.leaseId)).json()).toEqual({ state: "finished" });
      const lateFailure = await internal.inject({ method: "POST", url: "/internal/jobs/fail", headers: { "x-internal-secret": "test-internal-secret" }, payload: { ...where, type: "judge", leaseId: lease.leaseId, error: "late" } });
      expect(lateFailure.json()).toEqual({ state: "finished" });
      expect((await store.get("org/o1/notebook/n1/judgment/score1"))?.status).toBe("completed");
    } finally { await internal.close(); vi.unstubAllEnvs(); }
  });
  it("validates route identifiers before the handler", async () => {
    const checked = Fastify();
    registerRequestValidation(checked);
    checked.get("/test/:id", async () => ({ ok: true }));
    checked.get("/internal/metadata/query/:collection", async () => ({ ok: true }));
    expect((await checked.inject({ method: "GET", url: "/test/entry-1" })).statusCode).toBe(200);
    expect((await checked.inject({ method: "GET", url: "/test/a%2Fb" })).statusCode).toBe(400);
    expect((await checked.inject({ method: "GET", url: "/internal/metadata/query/org%2Fo1%2Fnotebook" })).statusCode).toBe(200);
    await checked.close();
  });
  it("keeps CORS preflight working with route parameter validation", async () => {
    const checked = Fastify();
    registerRequestValidation(checked);
    await checked.register(cors, { origin: true });
    checked.get("/test/:id", async () => ({ ok: true }));
    const response = await checked.inject({ method: "OPTIONS", url: "/test/a", headers: { origin: "https://example.com", "access-control-request-method": "GET" } });
    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("https://example.com");
    await checked.close();
  });
  it("validates entry resource maps and rejects oversized asset lists", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/entry/e1", { title: "Entry" });
    const headers = { authorization: "Bearer user-tok" };
    const url = "/org/o1/notebook/n1/entry/e1";
    expect((await app.inject({ method: "PATCH", url, headers, payload: { resources: { reference: { label: "manual" } } } })).statusCode).toBe(200);
    expect((await app.inject({ method: "PATCH", url, headers, payload: { resources: [] } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url, headers, payload: { assetIds: Array.from({ length: 501 }, (_, i) => `a${i}`) } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: `${url}/content`, headers, payload: { type: "doc", content: [null] } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: `${url}/content`, headers, payload: { type: "doc", content: [{ type: "paragraph" }] } })).statusCode).toBe(200);
  });

  it("authenticates and validates worker requests while preserving metadata paths and poison-message acknowledgement", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
    const internal = Fastify({ ajv: { customOptions: { coerceTypes: false } } });
    registerRequestValidation(internal);
    registerBinaryParsers(internal, 1024 * 1024);
    try {
      await registerInternalMetadataRoutes(internal);
      await registerInternalCompileRoutes(internal, storage);
      await registerInternalJobRoutes(internal);
      await registerJudgeInternalRoutes(internal, storage);
      await registerInternalAiRoutes(internal);
      await registerAiRoutes(internal);
      await registerPublicRoutes(internal, storage);
      const send = vi.fn(async (_message: import("../src/notifications/notificationPort.js").NotificationMessage) => {});
      await registerInternalServiceRoutes(internal, makeAuth({}), storage, { send });
      const headers = { "x-internal-secret": "test-internal-secret" };
      expect((await internal.inject({ method: "POST", url: "/internal/notify", payload: { to: "victim@example.com" } })).statusCode).toBe(403);
      expect(send).not.toHaveBeenCalled();
      expect((await internal.inject({ method: "POST", url: "/internal/notify", headers, payload: { to: 42 } })).statusCode).toBe(400);
      expect(send).not.toHaveBeenCalled();
      expect((await internal.inject({ method: "POST", url: "/internal/notify", headers, payload: { to: "person@example.com" } })).statusCode).toBe(200);
      expect(send).toHaveBeenCalledTimes(1);
      expect((await internal.inject({ method: "POST", url: "/internal/collab/flush", headers, payload: { orgId: "o1", notebookId: "n1", entryId: "e1", yjsBase64: "***" } })).statusCode).toBe(400);
      expect((await internal.inject({ method: "POST", url: "/internal/ai/complete", headers, payload: { prompt: "hello", temperature: "hot" } })).statusCode).toBe(400);
      expect((await internal.inject({ method: "GET", url: "/public/o/unknown" })).statusCode).toBe(404);
      expect((await internal.inject({ method: "POST", url: "/internal/jobs/j1/progress", payload: { orgId: 42 } })).statusCode).toBe(403);
      expect((await internal.inject({ method: "POST", url: "/internal/jobs/j1/progress", headers, payload: { orgId: 42 } })).statusCode).toBe(400);
      expect((await internal.inject({ method: "POST", url: "/internal/jobs/reconcile-dispatch" })).statusCode).toBe(403);
      expect((await internal.inject({ method: "POST", url: "/internal/jobs/reconcile-dispatch", headers })).statusCode).toBe(503);
      expect((await internal.inject({ method: "POST", url: "/internal/compile/failed", headers, payload: { orgId: "o1", notebookId: "n1", jobId: "missing", error: "failed" } })).statusCode).toBe(404);
      expect((await internal.inject({ method: "POST", url: "/internal/judge/failed", headers, payload: { orgId: "o1", notebookId: "n1", jobId: "missing", error: "failed" } })).statusCode).toBe(404);
      expect((await internal.inject({ method: "PUT", url: "/internal/metadata/doc/org/o1", headers, payload: { data: { name: "Org" } } })).statusCode).toBe(200);
      expect((await internal.inject({ method: "POST", url: "/internal/metadata/query/org%2Fo1%2Fnotebook", headers, payload: {} })).statusCode).toBe(200);
      expect((await internal.inject({ method: "POST", url: "/internal/metadata/query/org%2Fo1", headers, payload: {} })).statusCode).toBe(400);
      expect((await internal.inject({ method: "POST", url: "/internal/metadata/batch", headers, payload: { ops: [{ op: "set", path: "org/o2" }] } })).statusCode).toBe(400);
      expect((await internal.inject({ method: "GET", url: "/internal/compile/snapshot?orgId=o1&notebookId=n1%2Fbad", headers })).statusCode).toBe(400);
      await store.set("org/o1", { name: "Org" });
      await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
      await store.set("org/o1/notebook/n1", { name: "Notebook" });
      await store.set("org/o1/notebook/n1/job/job1", { jobId: "job1", type: "compile", status: "running", resourceKey: "notebook", createdBy: "u1", payload: {} });
      await store.set("org/o1/notebook/n1/jobLock/compile__notebook", { jobId: "job1" });
      const pdfHeaders = { ...headers, "content-type": "application/pdf" };
      const pdfUrl = "/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1";
      expect((await internal.inject({ method: "PUT", url: "/internal/compile/export?orgId=o1&notebookId=n1", headers: pdfHeaders, payload: Buffer.from("%PDF-1.7\n") })).statusCode).toBe(400);
      expect((await internal.inject({ method: "PUT", url: pdfUrl, headers: pdfHeaders, payload: Buffer.from("invalid") })).statusCode).toBe(400);
      expect((await internal.inject({ method: "PUT", url: pdfUrl, headers: pdfHeaders, payload: Buffer.from("%PDF-1.7\n") })).statusCode).toBe(200);
      expect((await internal.inject({ method: "PATCH", url: "/internal/judge/rubric", headers, payload: { orgId: "o1", notebookId: "n1", rubricId: "r1", matrix: { categories: [null] } } })).statusCode).toBe(400);
      expect((await internal.inject({ method: "POST", url: "/internal/judge/complete", headers, payload: { orgId: "o1", notebookId: "n1", judgmentId: "j1", result: { totalPoints: "ten" } } })).statusCode).toBe(400);
      await store.set("org/o1/notebook/n1/rubric/r1", { name: "Rubric", status: "normalizing" });
      const matrix = { title: "Rubric", categories: [{ id: "c1", name: "Design", maxPoints: 5, levels: [{ id: "l1", label: "Good", points: 5, description: "Good work" }] }], totalMaxPoints: 5 };
      const modelMatrix = { ...matrix, categories: [{ ...matrix.categories[0], levels: [{ ...matrix.categories[0].levels[0], points: "5" }] }] };
      expect((await internal.inject({ method: "PATCH", url: "/internal/judge/rubric", headers, payload: { orgId: "o1", notebookId: "n1", rubricId: "r1", status: "ready", matrix: modelMatrix } })).statusCode).toBe(200);
      expect((await store.get("org/o1/notebook/n1/rubric/r1"))?.matrix).toEqual(matrix);
      const poison = await internal.inject({ method: "POST", url: "/internal/jobs/dead-letter", headers, payload: { orgId: 42 } });
      expect(poison.statusCode).toBe(200);
      expect(poison.json()).toMatchObject({ ignored: true });
    } finally {
      await internal.close();
      vi.unstubAllEnvs();
    }
  });

  it("rejects malformed member, asset, and reorder requests", async () => {
    const headers = { authorization: "Bearer user-tok" };
    const cases = [
      { url: "/org/o1/members", payload: { uid: "u2", role: "superuser" } },
      { url: "/org/o1/assets", payload: { byteSize: -1 } },
      { url: "/org/o1/notebooks", payload: { access: { mode: "anyone" } } },
      { url: "/org/o1/notebook/n1/rubric/custom", payload: { matrix: { categories: [null] } } },
      { url: "/org/o1/notebook/n1/judge", payload: { rubricId: "r1", byok: { apiKey: 123 } } },
      { url: "/org/o1/notebook/n1/entry/reorder", payload: { mode: "day", orderedIds: [null] } },
    ];
    for (const { url, payload } of cases) {
      expect((await app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: "PUT", url: "/org/o1/projects/new", headers, payload: { title: "Project", highlights: [null] } })).statusCode).toBe(400);
  });

  it("rejects non-PDF compile output before writing it", async () => {
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await expect(recordCompilePreview({ orgId: "o1", notebookId: "n1", storage, pdf: Buffer.from("not a pdf") })).rejects.toMatchObject({ statusCode: 400 });
    expect(await storage.exists(gcsKeys.exportPdf("o1", "n1", "latest"))).toBe(false);
    await expect(recordCompilePreview({
      orgId: "o1", notebookId: "n1", storage, pdf: Buffer.from("%PDF-1.7\n"),
      settings: { version: 1, sections: ["entries"], pageSize: "letter", margin: "wide", fontSize: 11, accentColor: "112233", tableStyle: "plain" },
      filter: { include: ["Design"], exclude: [] },
    })).resolves.toMatchObject({ exportId: "latest" });
    expect(await store.get("org/o1/notebook/n1")).toMatchObject({
      lastPreviewSettings: { pageSize: "letter", margin: "wide", fontSize: 11 },
      lastPreviewFilter: { include: ["design"], exclude: [] },
    });
  });

  it("fences stale collab instances and out-of-order snapshots", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
    const internal = Fastify();
    try {
      await registerInternalServiceRoutes(internal, makeAuth({}), storage, { send: async () => {} });
      const headers = { "x-internal-secret": "test-internal-secret" };
      const owners = [randomUUID(), randomUUID()];
      const acquire = (ownerId: string) => internal.inject({ method: "POST", url: "/internal/collab/lease", headers, payload: { ownerId } });
      expect((await internal.inject({ method: "POST", url: "/internal/collab/lease", payload: { ownerId: owners[0] } })).statusCode).toBe(403);
      const contenders = await Promise.all(owners.map(acquire));
      expect(contenders.map((response) => response.statusCode).sort()).toEqual([200, 409]);
      const winner = contenders.findIndex((response) => response.statusCode === 200);
      const firstOwner = owners[winner];
      const secondOwner = owners[1 - winner];
      const first = contenders[winner].json();
      expect(first.token).toBeTruthy();
      expect((await acquire(firstOwner)).json().token).toBe(first.token);
      expect((await acquire(secondOwner)).statusCode).toBe(409);

      const entryPath = "org/o1/notebook/n1/entry/e1";
      await store.set(entryPath, { title: "Entry", yjsRev: 0 });
      const save = (leaseToken: string, sequence: number, text: string) => internal.inject({
        method: "POST", url: "/internal/collab/flush", headers,
        payload: { orgId: "o1", notebookId: "n1", entryId: "e1", leaseToken, sequence, yjsBase64: Buffer.from(text).toString("base64") },
      });
      expect((await save(first.token, 2, "newer" )).statusCode).toBe(200);
      expect((await save(first.token, 1, "older" )).statusCode).toBe(409);

      let releaseUpload!: () => void;
      let uploadStarted!: () => void;
      const uploadBlocked = new Promise<void>((resolve) => { releaseUpload = resolve; });
      const started = new Promise<void>((resolve) => { uploadStarted = resolve; });
      const putObject = storage.putObject.bind(storage);
      vi.spyOn(storage, "putObject").mockImplementation(async (key, data, contentType) => {
        if (Buffer.isBuffer(data) && data.toString() === "late") {
          uploadStarted();
          await uploadBlocked;
        }
        return putObject(key, data, contentType);
      });
      const lateSave = save(first.token, 3, "late").then((response) => response);
      await started;
      await store.update("system/collab-lease", { expiresAt: 0 });
      const second = (await acquire(secondOwner)).json();
      expect(second.token).not.toBe(first.token);
      expect((await save(second.token, 1, "current" )).statusCode).toBe(200);
      releaseUpload();
      expect((await lateSave).statusCode).toBe(409);
      expect((await save(first.token, 4, "stale" )).statusCode).toBe(409);
      const current = await store.get(entryPath);
      expect((await storage.getObject(String(current?.yjsGcsPath)))?.toString()).toBe("current");
      const loaded = await internal.inject({ method: "GET", url: "/internal/collab/yjs?orgId=o1&notebookId=n1&entryId=e1", headers });
      expect(Buffer.from(loaded.json().yjsBase64, "base64").toString()).toBe("current");
      await store.update("system/collab-lease", { expiresAt: 0 });
      const reacquired = (await acquire(secondOwner)).json();
      expect(reacquired.token).not.toBe(second.token);
      expect((await save(second.token, 2, "expired" )).statusCode).toBe(409);
      await storage.deleteObject(String(current?.yjsGcsPath));
      expect((await internal.inject({ method: "GET", url: "/internal/collab/yjs?orgId=o1&notebookId=n1&entryId=e1", headers })).statusCode).toBe(503);
    } finally {
      vi.unstubAllEnvs();
      await internal.close();
    }
  });
  let store: MemoryDocStore;
  let storage: MemoryStorage;
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    store = new MemoryDocStore();
    storage = new MemoryStorage();
    setDocumentStore(store);

    app = Fastify({ ajv: { customOptions: { coerceTypes: false } } });
    registerRequestValidation(app);
    const auth = makeAuth({
      "user-tok": { uid: "u1", email: "u1@example.com", displayName: "User One", grants: {}, emailVerified: true },
      "admin-tok": { uid: "a1", email: "a1@example.com", displayName: "Admin", platformRole: "service_admin", grants: {}, emailVerified: true },
    });
    const requireAuth = createAuthGuard(auth);
    app.addHook("preHandler", requireAuth);

    await registerUserRoutes(app, createNotificationPort(), storage);
    await registerAdminRoutes(app, undefined, storage);
    await registerOrgRoutes(app, storage, createNotificationPort());
    await registerJudgeUserRoutes(app, storage);
  });

  it("uses reusable unsubscribe tokens until a category is re-enabled", async () => {
    const headers = { authorization: "Bearer user-tok" };
    const initial = await app.inject({ method: "GET", url: "/user/me/email-preferences", headers });
    expect(initial.json()).toEqual({ orgInvites: true, commentMentions: true });
    expect((await app.inject({ method: "PATCH", url: "/user/me/email-preferences", headers, payload: { orgInvites: "false" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/user/me/email-preferences", headers, payload: { commentMentions: false } })).json().commentMentions).toBe(false);
    const publicApp = Fastify();
    await registerUnsubscribeRoutes(publicApp);
    const token = await createUnsubscribeToken("u1@example.com", "orgInvites");
    expect(token).not.toContain("u1@example.com");
    const tokenId = createHash("sha256").update(token).digest("hex");
    const stored = await store.get(`emailUnsubscribeToken/${tokenId}`);
    expect(JSON.stringify(stored)).not.toContain("u1@example.com");
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored?.expiresAt).toBeUndefined();
    expect((await publicApp.inject({ method: "GET", url: "/email/unsubscribe" })).statusCode).toBe(404);
    expect((await publicApp.inject({ method: "POST", url: "/email/unsubscribe/inspect", payload: { token } })).statusCode).toBe(200);
    expect((await getEmailPreferences("u1@example.com")).orgInvites).toBe(true);
    expect((await publicApp.inject({ method: "POST", url: "/email/unsubscribe", payload: { token: `${token}x` } })).statusCode).toBe(400);
    const results = await Promise.all([1, 2].map(() => publicApp.inject({ method: "POST", url: "/email/unsubscribe", payload: { token } })));
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 200]);
    expect((await getEmailPreferences("U1@example.com"))).toEqual({ orgInvites: false, commentMentions: false });
    const stale = await createUnsubscribeToken("u1@example.com", "orgInvites");
    await setEmailPreference("u1@example.com", "orgInvites", true);
    expect((await publicApp.inject({ method: "POST", url: "/email/unsubscribe", payload: { token: stale } })).statusCode).toBe(400);
    expect((await publicApp.inject({ method: "POST", url: "/email/unsubscribe", payload: { token } })).statusCode).toBe(400);
    expect((await getEmailPreferences("u1@example.com")).orgInvites).toBe(true);
    const expired = await createUnsubscribeToken("u1@example.com", "orgInvites");
    const expiredId = createHash("sha256").update(expired).digest("hex");
    await store.update(`emailUnsubscribeToken/${expiredId}`, { expiresAt: "2000-01-01T00:00:00.000Z" });
    expect((await publicApp.inject({ method: "POST", url: "/email/unsubscribe/inspect", payload: { token: expired } })).statusCode).toBe(200);
    const optional = resolveNotificationTemplate("comment_mention", { unsubscribeUrl: "https://example.com/unsubscribe#token=abc" });
    expect(optional.text).toContain("https://example.com/unsubscribe#token=abc");
    expect(optional.html).toContain("Email preferences / unsubscribe");
    expect(resolveNotificationTemplate("two_factor_otp", { unsubscribeUrl: "https://example.com" }).text).not.toContain("unsubscribe");
    await publicApp.close();
  });

  it("sends secondary-email verification tokens in a browser fragment", async () => {
    await store.set("profile/verify-user", { uid: "verify-user", email: "u1@example.com", secondaryEmails: [] });
    const send = vi.fn(async (_message: import("../src/notifications/notificationPort.js").NotificationMessage) => {});
    const accountApp = Fastify({ ajv: { customOptions: { coerceTypes: false } } });
    const auth = makeAuth({ "user-tok": { uid: "verify-user", email: "u1@example.com", emailVerified: true, grants: {} } });
    accountApp.addHook("preHandler", createAuthGuard(auth));
    await registerUserRoutes(accountApp, { send }, storage);
    const response = await accountApp.inject({ method: "POST", url: "/user/me/secondary-emails", headers: { authorization: "Bearer user-tok" }, payload: { email: "alt@example.com" } });
    expect(response.statusCode).toBe(200);
    const message = send.mock.calls[0]?.[0];
    const url = new URL(String(message?.data?.verifyUrl));
    expect(url.searchParams.has("verifyEmail")).toBe(false);
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    expect(token).toBeTruthy();
    const profile = await store.get("profile/verify-user");
    expect((profile?.secondaryEmails as Array<{ verifyExpiresAt: string }>)[0].verifyExpiresAt).toBeTruthy();
    const expired = (profile?.secondaryEmails as Array<Record<string, unknown>>).map((entry) => ({ ...entry, verifyExpiresAt: "2000-01-01T00:00:00.000Z" }));
    await store.update("profile/verify-user", { secondaryEmails: expired });
    expect((await accountApp.inject({ method: "POST", url: "/user/me/secondary-emails/verify", headers: { authorization: "Bearer user-tok" }, payload: { token } })).statusCode).toBe(410);
    expect((await accountApp.inject({ method: "POST", url: "/user/me/secondary-emails/resend", headers: { authorization: "Bearer user-tok" }, payload: { email: "alt@example.com" } })).statusCode).toBe(200);
    const replacement = new URLSearchParams(new URL(String(send.mock.calls[1][0].data?.verifyUrl)).hash.slice(1)).get("token");
    expect(replacement).not.toBe(token);
    expect((await accountApp.inject({ method: "POST", url: "/user/me/secondary-emails/verify", headers: { authorization: "Bearer user-tok" }, payload: { token: replacement } })).statusCode).toBe(200);
    await accountApp.close();
  });

  it("sends a fresh unsubscribe link without requiring a session", async () => {
    const send = vi.fn(async (_message: import("../src/notifications/notificationPort.js").NotificationMessage) => {});
    const publicApp = Fastify();
    await registerUnsubscribeRoutes(publicApp, { send });
    const response = await publicApp.inject({ method: "POST", url: "/email/unsubscribe/resend", payload: { email: "recipient@example.com", category: "commentMentions" } });
    expect(response.statusCode).toBe(200);
    const link = send.mock.calls[0][0].text?.match(/https?:\/\/\S+/)?.[0];
    const token = new URLSearchParams(new URL(link!).hash.slice(1)).get("token");
    const inspect = await publicApp.inject({ method: "POST", url: "/email/unsubscribe/inspect", payload: { token } });
    expect(inspect.json()).toEqual({ category: "commentMentions" });
    await publicApp.close();
  });

  it("restricts asset takedowns to service admins and records the removal", async () => {
    await store.set("org/o1/notebook/n1/asset/a1", { gcsPath: "asset/file", gcsPathOriginal: "asset/original" });
    await storage.putObject("asset/file", "content");
    await storage.putObject("asset/original", "original");
    const payload = { orgId: "o1", notebookId: "n1", assetId: "a1", reason: "Copyright report 123" };
    const denied = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer user-tok" }, payload });
    expect(denied.statusCode).toBe(403);
    expect(await storage.exists("asset/file")).toBe(true);
    const response = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload });
    expect(response.statusCode).toBe(200);
    expect(await store.get("org/o1/notebook/n1/asset/a1")).toBeNull();
    expect(await storage.exists("asset/file")).toBe(false);
    expect(await storage.exists("asset/original")).toBe(false);
    expect(await store.get(`assetTakedown/${response.json().auditId}`)).toMatchObject({ actorUid: "a1", status: "completed", reason: payload.reason });
    await store.set("profile/u2", { uid: "u2", displayName: "Person", imageAssetId: "avatar" });
    await storage.putObject("profile/u2/avatar", "image");
    const avatar = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload: { uid: "u2", reason: "Copyright report 124" } });
    expect(avatar.statusCode).toBe(200);
    expect(await storage.exists("profile/u2/avatar")).toBe(false);
    expect(await store.get("profile/u2")).toEqual({ uid: "u2", displayName: "Person" });
    await store.set("org/o1/asset/a2", { gcsPath: "asset/failure" });
    const deletion = vi.spyOn(storage, "deleteObject").mockRejectedValueOnce(new Error("storage failure"));
    const failed = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload: { orgId: "o1", assetId: "a2", reason: "Copyright report 125" } });
    expect(failed.statusCode).toBe(500);
    expect(await store.get("org/o1/asset/a2")).not.toBeNull();
    expect((await store.query("assetTakedown")).find((row) => row.assetId === "a2")?.status).toBe("failed");
    deletion.mockRestore();
  });

  it("honors invite opt-outs even for recipients without accounts", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const headers = { authorization: "Bearer user-tok" };
      const payload = { email: "invitee@example.com", role: "member" };
      expect((await app.inject({ method: "POST", url: "/org/o1/invites", headers, payload })).statusCode).toBe(200);
      expect(log.mock.calls.some((args) => String(args[0]).includes("template=org_invite"))).toBe(true);
      log.mockClear();
      await setEmailPreference(payload.email, "orgInvites", false);
      expect((await app.inject({ method: "POST", url: "/org/o1/invites", headers, payload })).statusCode).toBe(200);
      expect(log.mock.calls.some((args) => String(args[0]).includes("template=org_invite"))).toBe(false);
    } finally { log.mockRestore(); }
  });

  it("invalidates references to trashed phases, restores them, and requires Trash before purge", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    const phase = { name: "Design", description: "", iconName: "Shapes", color: "#000000", order: 0 };
    await store.set("org/o1/notebook/n1", { name: "Notebook", phases: { p1: phase } });
    await store.set("org/o1/notebook/n1/entry/e1", { title: "Entry", authors: ["u1"], date: "2026-01-01", phase: "p1", isValid: true });
    const headers = { authorization: "Bearer user-tok" };
    const base = "/org/o1/notebook/n1";
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1/permanent`, headers })).statusCode).toBe(409);
    expect((await app.inject({ method: "PATCH", url: base, headers, payload: { phases: {} } })).statusCode).toBe(409);
    expect((await app.inject({ method: "PATCH", url: base, headers, payload: { phases: { p1: { ...phase, deletedAt: "2026-01-01" } } } })).statusCode).toBe(409);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1`, headers })).statusCode).toBe(200);
    expect((await store.get("org/o1/notebook/n1/entry/e1"))?.isValid).toBe(false);
    expect((await app.inject({ method: "POST", url: `${base}/phases/p1/restore`, headers })).statusCode).toBe(200);
    expect((await store.get("org/o1/notebook/n1/entry/e1"))?.isValid).toBe(true);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1`, headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1/permanent`, headers })).statusCode).toBe(200);
    const entry = await store.get("org/o1/notebook/n1/entry/e1");
    expect(entry?.phase).toBe("p1");
    expect(entry?.isValid).toBe(false);
  });

  it("renames grades without changing the rubric and rejects invalid or trashed updates", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const path = "org/o1/notebook/n1/judgment/g1";
    await store.set(path, { rubricName: "Original rubric", status: "completed" });
    const url = "/org/o1/notebook/n1/judgments/g1";
    const headers = { authorization: "Bearer user-tok" };
    expect((await app.inject({ method: "PATCH", url, headers, payload: { name: "  Finals  " } })).statusCode).toBe(200);
    expect(await store.get(path)).toMatchObject({ name: "Finals", rubricName: "Original rubric" });
    expect((await app.inject({ method: "PATCH", url, headers, payload: { name: "  " } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url, headers, payload: { name: "New", rubricName: "Changed" } })).statusCode).toBe(200);
    expect((await store.get(path))?.rubricName).toBe("Original rubric");
    await store.update(path, { status: "running" });
    expect((await app.inject({ method: "PATCH", url, headers, payload: { name: "New" } })).statusCode).toBe(409);
    await store.update(path, { deletedAt: "2026-01-01" });
    expect((await app.inject({ method: "PATCH", url, headers, payload: { name: "New" } })).statusCode).toBe(404);
  });

  it("requires Trash before permanently deleting supported objects and allows restore", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const headers = { authorization: "Bearer user-tok" };
    const base = "/org/o1/notebook/n1";
    const objects = [
      { path: "entry/e1", doc: "org/o1/notebook/n1/entry/e1", data: { title: "Entry" } },
      { path: "rubric/r1", doc: "org/o1/notebook/n1/rubric/r1", data: { name: "Rubric", status: "ready" } },
      { path: "judgments/g1", doc: "org/o1/notebook/n1/judgment/g1", data: { status: "completed" } },
      { path: "exports/p1", doc: "org/o1/notebook/n1/compileExport/p1", data: { createdAt: "2026-01-01", label: "PDF" } },
    ];
    for (const object of objects) {
      await store.set(object.doc, object.data);
      if (object.path === "exports/p1") {
        await storage.putObject("org/o1/notebook/n1/export/p1.pdf", Buffer.from("pdf"), "application/pdf");
        expect((await app.inject({ method: "GET", url: `${base}/exports/p1/pdf`, headers })).statusCode).toBe(200);
      }
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}/permanent`, headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).statusCode).toBe(200);
      expect((await store.get(object.doc))?.deletedAt).toBeTruthy();
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).json()).toMatchObject({ alreadyTrashed: true });
      expect((await app.inject({ method: "POST", url: `${base}/${object.path}/restore`, headers, payload: { unexpected: true } })).statusCode).toBe(400);
      expect((await store.get(object.doc))?.deletedAt).toBeTruthy();
      if (object.path === "judgments/g1") {
        expect((await app.inject({ method: "GET", url: `${base}/judgments`, headers })).json()).toHaveLength(0);
        expect((await app.inject({ method: "GET", url: `${base}/judgments?trashed=1`, headers })).json()).toHaveLength(1);
      }
      if (object.path === "exports/p1") {
        expect((await app.inject({ method: "GET", url: `${base}/exports`, headers })).json().exports).toHaveLength(0);
        expect((await app.inject({ method: "GET", url: `${base}/exports?trashed=1`, headers })).json().exports).toHaveLength(1);
        expect((await app.inject({ method: "GET", url: `${base}/exports/p1/url`, headers })).statusCode).toBe(404);
      }
      expect((await app.inject({ method: "POST", url: `${base}/${object.path}/restore`, headers })).statusCode).toBe(200);
      expect((await store.get(object.doc))?.deletedAt).toBeNull();
      if (object.path === "exports/p1") expect((await app.inject({ method: "GET", url: `${base}/exports/p1/pdf`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}/permanent`, headers })).statusCode).toBe(200);
      expect(await store.get(object.doc)).toBeNull();
      if (object.path === "exports/p1") expect(await storage.getObject("org/o1/notebook/n1/export/p1.pdf")).toBeNull();
    }
    await store.set("org/o1/notebook/n1/judgment/running", { status: "running" });
    expect((await app.inject({ method: "DELETE", url: `${base}/judgments/running`, headers })).statusCode).toBe(409);
    await store.set("org/o1/notebook/n1/member/legacy", { name: "Legacy contributor" });
    expect((await app.inject({ method: "DELETE", url: `${base}/members/legacy/permanent`, headers })).statusCode).toBe(409);
  });

  it("distinguishes blank creation, no-option actions, and required inputs", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const headers = { authorization: "Bearer user-tok" };
    const base = "/org/o1/notebook/n1";
    expect((await app.inject({ method: "POST", url: "/org/o1/invites", headers })).statusCode).toBe(200);
    const notebook = await app.inject({ method: "POST", url: "/org/o1/notebooks", headers });
    expect(notebook.statusCode).toBe(200);
    expect(notebook.json().name).toBe("Untitled Notebook");
    expect((await app.inject({ method: "POST", url: `${base}/folders`, headers, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `${base}/share-links`, headers, payload: {} })).statusCode).toBe(400);
    const blank = await app.inject({ method: "POST", url: `${base}/entries`, headers });
    expect(blank.statusCode).toBe(200);
    expect(blank.json().title).toBe("Untitled Entry");
    const named = await app.inject({ method: "POST", url: `${base}/entries`, headers, payload: { title: "Named" } });
    expect(named.json().title).toBe("Named");
    const comments = `${base}/entry/${named.json().id}/comments`;
    expect((await app.inject({ method: "POST", url: comments, headers })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: comments, headers, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: comments, headers, payload: { body: "Hello" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: `${base}/jobs`, headers, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `${base}/jobs`, headers })).statusCode).toBe(400);
    const genericJudge = await app.inject({ method: "POST", url: `${base}/jobs`, headers, payload: { type: "judge", payload: { byok: { apiKey: "private-key" } } } });
    expect(genericJudge.statusCode).toBe(400);
    expect(JSON.stringify([...store.docs.values()])).not.toContain("private-key");
    expect((await app.inject({ method: "POST", url: `${base}/judge`, headers, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/user/me", headers, payload: {} })).statusCode).toBe(400);
    const rubric = await app.inject({ method: "POST", url: `${base}/rubric/custom`, headers });
    expect(rubric.statusCode).toBe(201);
  });

  it("keeps a trashed publication record when storage deletion fails", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/compileExport/p1", { deletedAt: "2026-01-01T00:00:00Z" });
    vi.spyOn(storage, "deleteObject").mockRejectedValueOnce(new Error("storage unavailable"));
    const result = await app.inject({ method: "DELETE", url: "/org/o1/notebook/n1/exports/p1/permanent", headers: { authorization: "Bearer user-tok" } });
    expect(result.statusCode).toBe(500);
    expect(await store.get("org/o1/notebook/n1/compileExport/p1")).toBeTruthy();
  });

  it("broadcasts rubric Trash and restore changes to the active notebook", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/rubric/r1", { name: "Rubric", status: "ready" });
    const write = vi.fn();
    const unsubscribe = subscribeNotebookEvents("o1", "n1", { write, writableEnded: false } as unknown as Parameters<typeof subscribeNotebookEvents>[2]);
    try {
      const headers = { authorization: "Bearer user-tok" };
      expect((await app.inject({ method: "DELETE", url: "/org/o1/notebook/n1/rubric/r1", headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: "/org/o1/notebook/n1/rubric/r1/restore", headers })).statusCode).toBe(200);
      expect(write.mock.calls.filter(([chunk]) => String(chunk).includes("event: rubrics.changed"))).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });

  it("allows members to leave only themselves and protects the last owner", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "member" });
    await store.set("org/o1/member/owner", { uid: "owner", role: "owner" });
    await store.set("profile/u1/orgMembership/o1", { orgId: "o1", role: "member" });
    const headers = { authorization: "Bearer user-tok" };
    const forbidden = await app.inject({ method: "DELETE", url: "/org/o1/members/owner", headers });
    expect(forbidden.statusCode).toBe(403);
    const leave = await app.inject({ method: "DELETE", url: "/org/o1/members/u1", headers });
    expect(leave.statusCode).toBe(200);
    expect(await store.get("org/o1/member/u1")).toBeNull();
    expect(await store.get("profile/u1/orgMembership/o1")).toBeNull();
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.delete("org/o1/member/owner");
    const lastOwner = await app.inject({ method: "DELETE", url: "/org/o1/members/u1", headers });
    expect(lastOwner.statusCode).toBe(400);
    expect(await store.get("org/o1/member/u1")).toBeTruthy();
  });

  it("POST /user/me/bootstrap creates profile/{uid} without touching user/{uid}", async () => {
    await store.set("user/u1", { id: "u1", email: "u1@example.com", name: "BetterAuth Name" });

    const res = await app.inject({
      method: "POST",
      url: "/user/me/bootstrap",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ uid: "u1", email: "u1@example.com" });
    expect(await store.get("profile/u1")).toBeTruthy();
    expect(await store.get("user/u1")).toMatchObject({ name: "BetterAuth Name" });
  });

  it("enforces service_admin on /admin/orgs and allows paginated admin access", async () => {
    await store.set("org/o1", { name: "Org 1", createdAt: "2026-01-01T00:00:00Z" });

    const forbidden = await app.inject({
      method: "GET",
      url: "/admin/orgs",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(forbidden.statusCode).toBe(403);

    const ok = await app.inject({
      method: "GET",
      url: "/admin/orgs?limit=10",
      headers: { authorization: "Bearer admin-tok" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toHaveLength(1);
    expect(ok.json()[0]).toMatchObject({ id: "o1", name: "Org 1" });
  });

  it("PATCH /admin/users/:uid demotes service_admin and clears platformRole", async () => {
    await store.set("profile/a1", {
      uid: "a1",
      email: "a1@example.com",
      platformRole: "service_admin",
      grants: {},
    });
    await store.set("profile/a2", {
      uid: "a2",
      email: "a2@example.com",
      platformRole: "service_admin",
      grants: { platformAi: true },
    });

    const selfDemote = await app.inject({
      method: "PATCH",
      url: "/admin/users/a1",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(selfDemote.statusCode).toBe(400);
    expect(selfDemote.json().error).toMatch(/yourself/i);

    const demote = await app.inject({
      method: "PATCH",
      url: "/admin/users/a2",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(demote.statusCode).toBe(200);
    expect(demote.json().platformRole).toBeUndefined();
    const a2 = await store.get("profile/a2");
    expect(a2?.platformRole).toBeUndefined();
    expect(a2?.email).toBe("a2@example.com");
    expect(a2?.grants).toEqual({ platformAi: true });
  });

  it("PATCH /admin/users/:uid refuses demoting the last service_admin", async () => {
    await store.set("profile/only-admin", {
      uid: "only-admin",
      email: "only@example.com",
      platformRole: "service_admin",
      grants: {},
    });

    const res = await app.inject({
      method: "PATCH",
      url: "/admin/users/only-admin",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/last service admin/i);
    expect((await store.get("profile/only-admin"))?.platformRole).toBe("service_admin");
  });

  it("PATCH /admin/users/:uid promotes a user to service_admin", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
    });

    const res = await app.inject({
      method: "PATCH",
      url: "/admin/users/u1",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: "service_admin" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().platformRole).toBe("service_admin");
    expect((await store.get("profile/u1"))?.platformRole).toBe("service_admin");
  });

  it("GET /org returns user orgs from profile/{uid}/orgMembership", async () => {
    await store.set("profile/u1/orgMembership/o1", { orgId: "o1", name: "Robotics", role: "owner" });

    const res = await app.inject({
      method: "GET",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(res.json()[0]).toMatchObject({ id: "o1", name: "Robotics", role: "owner" });
  });

  it("POST /org writes orgMembership and team member add/remove syncs member.teamIds", async () => {
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer admin-tok" },
      payload: { name: "VEX Robotics", slug: "vex-robotics" },
    });
    expect(createOrg.statusCode).toBe(200);
    const orgId = createOrg.json().id as string;
    await store.set(`org/${orgId}/member/u1`, {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set(`profile/u1/orgMembership/${orgId}`, {
      id: orgId,
      name: "VEX Robotics",
      slug: "vex-robotics",
      role: "owner",
    });

    const listOrgs = await app.inject({
      method: "GET",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(listOrgs.statusCode).toBe(200);
    expect(listOrgs.json()).toHaveLength(1);
    expect(listOrgs.json()[0]).toMatchObject({ id: orgId, name: "VEX Robotics", role: "owner" });

    const createTeam = await app.inject({
      method: "POST",
      url: `/org/${orgId}/teams`,
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "Build Team" },
    });
    expect(createTeam.statusCode).toBe(200);
    const teamId = createTeam.json().id as string;

    const addTeamMember = await app.inject({
      method: "PUT",
      url: `/org/${orgId}/teams/${teamId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(addTeamMember.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({ teamIds: [teamId] });

    const rmTeamMember = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}/teams/${teamId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(rmTeamMember.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({ teamIds: [] });
  });

  it("invite re-accept merges member fields and never demotes role", async () => {
    await store.set("org/o1", { name: "Org", slug: "org", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/o1/member/u1", {
      uid: "u1",
      role: "admin",
      displayName: "Custom Name",
      title: "Captain",
      imageAssetId: "img1",
      status: "alumni",
      alumniAt: "2026-02-01T00:00:00Z",
      public: false,
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/o1", {
      orgId: "o1",
      name: "Org",
      slug: "org",
      role: "admin",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("invite/inv1", {
      id: "inv1",
      orgId: "o1",
      role: "member",
      status: "pending",
      createdBy: "a1",
      createdAt: "2026-03-01T00:00:00Z",
      expiresAt: "2099-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "POST",
      url: "/invites/inv1/accept",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    const member = await store.get("org/o1/member/u1");
    expect(member).toMatchObject({
      role: "admin",
      displayName: "Custom Name",
      title: "Captain",
      imageAssetId: "img1",
      status: "alumni",
      alumniAt: "2026-02-01T00:00:00Z",
      public: false,
    });
  });

  it("DELETE member and DELETE org clear reverse orgMembership indexes", async () => {
    await store.set("profile/a1", {
      uid: "a1",
      email: "a1@example.com",
      platformRole: "service_admin",
      grants: {},
    });
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer admin-tok" },
      payload: { name: "Cascade Org" },
    });
    const orgId = createOrg.json().id as string;
    await store.set(`org/${orgId}/member/u1`, {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set(`profile/u1/orgMembership/${orgId}`, {
      id: orgId,
      name: "Cascade Org",
      role: "owner",
    });
    await store.set(`org/${orgId}/member/u2`, {
      uid: "u2",
      role: "member",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set(`profile/u2/orgMembership/${orgId}`, {
      orgId,
      name: "Cascade Org",
      role: "member",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const rm = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}/members/u2`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(rm.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u2`)).toBeNull();
    expect(await store.get(`profile/u2/orgMembership/${orgId}`)).toBeNull();

    const delOrg = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(delOrg.statusCode).toBe(200);
    expect(await store.get(`profile/u1/orgMembership/${orgId}`)).toBeNull();
  });

  it("PATCH org name refreshes membership summaries", async () => {
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer admin-tok" },
      payload: { name: "Old Name" },
    });
    const orgId = createOrg.json().id as string;
    await store.set(`org/${orgId}/member/u1`, {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set(`profile/u1/orgMembership/${orgId}`, {
      id: orgId,
      name: "Old Name",
      role: "owner",
    });
    const patch = await app.inject({
      method: "PATCH",
      url: `/org/${orgId}`,
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "New Name" },
    });
    expect(patch.statusCode).toBe(200);
    expect(await store.get(`profile/u1/orgMembership/${orgId}`)).toMatchObject({
      name: "New Name",
      role: "owner",
    });
  });

  it("DELETE /admin/users cascades memberships", async () => {
    process.env.DEV_ADMIN_DELETE = "true";
    await store.set("profile/u1", { uid: "u1", email: "u1@example.com", grants: {} });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/o9", { name: "Z", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/o9/member/u1", { uid: "u1", role: "member", joinedAt: "2026-01-01T00:00:00Z" });
    await store.set("profile/u1/orgMembership/o9", {
      orgId: "o9",
      name: "Z",
      role: "member",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "DELETE",
      url: "/admin/users/u1",
      headers: { authorization: "Bearer admin-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(await store.get("org/o9/member/u1")).toBeNull();
    expect(await store.get("profile/u1/orgMembership/o9")).toBeNull();
    expect(await store.get("profile/u1")).toBeNull();
    expect(await store.get("user/u1")).toBeNull();
  });

  it("DELETE /user/me refuses sole org owners (#48 P1)", async () => {
    await store.set("profile/u1", { uid: "u1", email: "u1@example.com", grants: {} });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/owned", { name: "Mine", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/owned/member/u1", {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/owned", {
      orgId: "owned",
      name: "Mine",
      role: "owner",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "DELETE",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: "sole_owner", orgIds: ["owned"] });
    expect(await store.get("profile/u1")).toBeTruthy();
  });

  it("DELETE /user/me cascades when not a sole owner (#48 P1)", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
      imageAssetId: "avatar",
    });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/shared", { name: "Shared", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/shared/member/u1", {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("org/shared/member/u2", {
      uid: "u2",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/shared", {
      orgId: "shared",
      name: "Shared",
      role: "owner",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("emailClaim/u1@example.com", { uid: "u1", kind: "primary" });

    const res = await app.inject({
      method: "DELETE",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "deleted", uid: "u1" });
    expect(await store.get("org/shared/member/u1")).toBeNull();
    expect(await store.get("org/shared/member/u2")).toBeTruthy();
    expect(await store.get("profile/u1")).toBeNull();
    expect(await store.get("user/u1")).toBeNull();
    expect(await store.get("emailClaim/u1@example.com")).toBeNull();
  });

  it("POST secondary-emails rejects another account primary/verified secondary", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
      secondaryEmails: [],
    });
    await store.set("profile/other", {
      uid: "other",
      email: "taken@example.com",
      grants: {},
      secondaryEmails: [{ email: "alt@example.com", verified: true, addedAt: "2026-01-01T00:00:00Z" }],
    });

    const primaryClash = await app.inject({
      method: "POST",
      url: "/user/me/secondary-emails",
      headers: { authorization: "Bearer user-tok" },
      payload: { email: "taken@example.com" },
    });
    expect(primaryClash.statusCode).toBe(409);
    expect(primaryClash.json().error).toBe("email_taken");

    const secondaryClash = await app.inject({
      method: "POST",
      url: "/user/me/secondary-emails",
      headers: { authorization: "Bearer user-tok" },
      payload: { email: "alt@example.com" },
    });
    expect(secondaryClash.statusCode).toBe(409);
  });

  it("new membership persists profile displayName defaults; account rename does not clobber override", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      displayName: "Profile Default",
      grants: {},
    });
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer admin-tok" },
      payload: { name: "Identity Org" },
    });
    const orgId = createOrg.json().id as string;
    await store.set(`org/${orgId}/member/u1`, {
      uid: "u1",
      displayName: "Profile Default",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({
      displayName: "Profile Default",
      role: "owner",
    });

    await app.inject({
      method: "PATCH",
      url: `/org/${orgId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
      payload: { displayName: "Org Override" },
    });
    await app.inject({
      method: "PATCH",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
      payload: { displayName: "New Profile Name" },
    });
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({
      displayName: "Org Override",
    });
    expect(await store.get("profile/u1")).toMatchObject({
      displayName: "New Profile Name",
    });
  });

  it("does not consume the compile rate limit when no entries match", async () => {
    resetRateLimitBucketsForTests();
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/entry/e1", {
      title: "Entry", authors: ["Ada"], date: "2026-01-01", tags: [{ key: "design", name: "Design" }],
    });
    const headers = { authorization: "Bearer user-tok" };
    const url = "/org/o1/notebook/n1/compile";
    const empty = await app.inject({
      method: "POST", url, headers, payload: { filter: { include: ["Nope"], exclude: [] } },
    });
    expect(empty.statusCode).toBe(409);
    expect(empty.json()).toMatchObject({ error: "no_matching_entries", matchCount: 0 });
    const confirmed = await app.inject({
      method: "POST", url, headers, payload: { filter: { include: ["Nope"], exclude: [] }, confirmEmpty: true },
    });
    expect(confirmed.statusCode).not.toBe(429);
    expect([202, 502, 503]).toContain(confirmed.statusCode);
  });

  it("lets accessors inspect compile settings and rejects writes without edit permission", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const headers = { authorization: "Bearer user-tok" };
    const url = "/org/o1/notebook/n1/compile/settings";
    const defaults = await app.inject({ method: "GET", url, headers });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json()).toEqual({ settings: DEFAULT_COMPILE_SETTINGS });
    const saved = await app.inject({
      method: "PUT", url, headers,
      payload: { ...DEFAULT_COMPILE_SETTINGS, pageSize: "letter", accentColor: "#112233", sections: ["toc"] },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().settings).toMatchObject({ pageSize: "letter", accentColor: "112233", sections: ["toc", "entries"] });
    expect((await app.inject({ method: "PUT", url, headers, payload: { ...DEFAULT_COMPILE_SETTINGS, accentColor: "nope!!" } })).statusCode).toBe(400);
    await store.update("org/o1/notebook/n1", { archivedAt: "2026-01-01T00:00:00.000Z" });
    const inspected = await app.inject({ method: "GET", url, headers });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json().settings.pageSize).toBe("letter");
    expect((await app.inject({ method: "PUT", url, headers, payload: DEFAULT_COMPILE_SETTINGS })).statusCode).toBe(403);
    await store.delete("org/o1/member/u1");
    expect((await app.inject({ method: "GET", url, headers })).statusCode).toBe(403);
  });

  it("does not consume the compile rate limit when backup dispatch is unavailable", async () => {
    resetRateLimitBucketsForTests();
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const headers = { authorization: "Bearer user-tok" };
    const exported = await app.inject({ method: "POST", url: "/org/o1/notebook/n1/backup/export", headers, payload: {} });
    expect(exported.statusCode).toBe(503);
    const compiled = await app.inject({ method: "POST", url: "/org/o1/notebook/n1/compile", headers, payload: { confirmEmpty: true } });
    expect(compiled.statusCode).not.toBe(429);
  });
});
