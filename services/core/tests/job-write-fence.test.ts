import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gcsKeys, jobLockPath, jobPath, rubricPath, type DocumentBatchOp, type DocumentData, type DocumentQueryOpts, type DocumentStore } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { MemoryStorage } from "../src/storage/storagePort.js";
import { registerBinaryParsers } from "../src/http/binaryParser.js";
import { registerRequestValidation } from "../src/http/validate.js";
import { registerInternalCompileRoutes } from "../src/routes/internalCompile.js";
import { registerInternalJobRoutes } from "../src/routes/internalJobs.js";
import { registerJudgeInternalRoutes } from "../src/routes/judge.js";
import { cancelJob } from "../src/jobs/leasedOutcomes.js";
import { claimWorkerJob } from "../src/jobs/workerLease.js";
import { resolveExportPdfKey } from "../src/compile/recordCompileExport.js";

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
  async get(path: string) { const data = this.docs.get(path); return data ? { ...data } : null; }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) { this.docs.set(path, { ...(opts?.merge ? this.docs.get(path) : {}), ...data }); }
  async update(path: string, data: DocumentData) { await this.set(path, data, { merge: true }); }
  async delete(path: string) { this.docs.delete(path); }
  async query(collectionPath: string, opts?: DocumentQueryOpts) {
    const prefix = `${collectionPath}/`;
    return [...this.docs.entries()].filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/")).map(([key, value]) => ({ id: key.slice(prefix.length), ...value })).slice(0, opts?.limit);
  }
  async batch(ops: DocumentBatchOp[]) {
    for (const op of ops) {
      if (op.op === "delete") this.docs.delete(op.path);
      else if (op.op === "set") await this.set(op.path, op.data, { merge: op.merge });
      else await this.update(op.path, op.data);
    }
  }
}

const pdf = Buffer.from("%PDF-1.7\nstale");
const nextPdf = Buffer.from("%PDF-1.7\ncurrent");
const headers = { "x-internal-secret": "test-internal-secret", "content-type": "application/pdf" };

async function setup() {
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
  const store = new MemoryDocStore();
  const storage = new MemoryStorage();
  setDocumentStore(store as never);
  await store.set("org/o1", { name: "Org" });
  await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
  await store.set("org/o1/notebook/n1", { name: "Notebook" });
  const app = Fastify();
  registerRequestValidation(app);
  registerBinaryParsers(app, 1024 * 1024);
  await registerInternalCompileRoutes(app, storage);
  await registerInternalJobRoutes(app, null, { usesOutbox: true, supports: () => true, enqueue: async () => undefined });
  await registerJudgeInternalRoutes(app, storage);
  return { store, storage, app };
}

afterEach(() => {
  setDocumentStore(null);
  vi.unstubAllEnvs();
});

describe("job write fence", () => {
  it("publishes an unleased compile job and deletes the staging PDF", async () => {
    const { store, storage, app } = await setup();
    await store.set(jobPath("o1", "n1", "job1"), { jobId: "job1", type: "compile", status: "running", resourceKey: "notebook", createdBy: "u1", payload: {} });
    await store.set(jobLockPath("o1", "n1", "compile", "notebook"), { jobId: "job1" });
    await storage.putObject(gcsKeys.exportPdf("o1", "n1", "latest"), pdf, "application/pdf");
    const response = await app.inject({ method: "PUT", url: "/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1", headers, payload: nextPdf });
    expect(response.statusCode).toBe(200);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(nextPdf);
    expect(await storage.exists(gcsKeys.compileJobPdf("o1", "n1", "job1"))).toBe(false);
    expect((await store.get(jobPath("o1", "n1", "job1")))?.status).toBe("succeeded");
    await app.close();
  });

  it("does not let a leased or stale compile worker replace the preview PDF", async () => {
    const { store, storage, app } = await setup();
    const where = { orgId: "o1", notebookId: "n1", jobId: "job1" };
    await store.set(jobPath("o1", "n1", "job1"), { ...where, type: "compile", status: "queued", resourceKey: "notebook", createdBy: "u1", leaseRequired: true, payload: {} });
    await store.set(jobLockPath("o1", "n1", "compile", "notebook"), { jobId: "job1" });
    await storage.putObject(gcsKeys.exportPdf("o1", "n1", "latest"), pdf, "application/pdf");
    const first = await claimWorkerJob(where, "compile");
    if (first.state !== "claimed") throw new Error("expected claim");
    expect((await app.inject({ method: "PUT", url: "/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1", headers, payload: nextPdf })).statusCode).toBe(409);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(pdf);
    await store.update(jobPath("o1", "n1", "job1"), { leaseExpiresAt: Date.now() - 1 });
    const current = await claimWorkerJob(where, "compile");
    if (current.state !== "claimed") throw new Error("expected replacement");
    expect((await app.inject({ method: "PUT", url: `/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1&leaseId=${first.leaseId}`, headers, payload: nextPdf })).statusCode).toBe(409);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(pdf);
    expect((await app.inject({ method: "PUT", url: `/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1&leaseId=${current.leaseId}`, headers, payload: nextPdf })).statusCode).toBe(200);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(nextPdf);
    expect(await resolveExportPdfKey("o1", "n1", "latest", storage)).toEqual({ key: gcsKeys.exportPdf("o1", "n1", "latest"), exportId: "latest" });
    await app.close();
  });

  it("keeps the preview PDF when a job is cancelled or the requester loses access", async () => {
    const { store, storage, app } = await setup();
    await store.set(jobPath("o1", "n1", "job1"), { jobId: "job1", type: "compile", status: "running", resourceKey: "notebook", createdBy: "u1", leaseRequired: true, payload: {} });
    await store.set(jobLockPath("o1", "n1", "compile", "notebook"), { jobId: "job1" });
    await storage.putObject(gcsKeys.exportPdf("o1", "n1", "latest"), pdf, "application/pdf");
    const claim = await claimWorkerJob({ orgId: "o1", notebookId: "n1", jobId: "job1" }, "compile");
    if (claim.state !== "claimed") throw new Error("expected claim");
    await cancelJob({ orgId: "o1", notebookId: "n1", jobId: "job1" });
    expect((await app.inject({ method: "PUT", url: `/internal/compile/export?orgId=o1&notebookId=n1&jobId=job1&leaseId=${claim.leaseId}`, headers, payload: nextPdf })).statusCode).toBe(409);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(pdf);

    await store.set(jobPath("o1", "n1", "job2"), { jobId: "job2", type: "compile", status: "queued", resourceKey: "notebook", createdBy: "u1", leaseRequired: true, payload: {} });
    await store.set(jobLockPath("o1", "n1", "compile", "notebook"), { jobId: "job2" });
    const next = await claimWorkerJob({ orgId: "o1", notebookId: "n1", jobId: "job2" }, "compile");
    if (next.state !== "claimed") throw new Error("expected claim");
    await store.delete("org/o1/member/u1");
    expect((await app.inject({ method: "PUT", url: `/internal/compile/export?orgId=o1&notebookId=n1&jobId=job2&leaseId=${next.leaseId}`, headers, payload: nextPdf })).statusCode).toBe(403);
    expect(await storage.getObject(gcsKeys.exportPdf("o1", "n1", "latest"))).toEqual(pdf);
    await app.close();
  });

  it("rejects legacy callbacks and stale rubric writes for leased judge jobs", async () => {
    const { store, app } = await setup();
    const where = { orgId: "o1", notebookId: "n1", jobId: "job1" };
    await store.set(jobPath("o1", "n1", "job1"), { ...where, type: "judge", status: "queued", resourceKey: "rubric-normalize:r1", createdBy: "u1", leaseRequired: true, payload: { phase: "normalize", rubricId: "r1" } });
    await store.set(jobLockPath("o1", "n1", "judge", "rubric-normalize:r1"), { jobId: "job1" });
    await store.set(rubricPath("o1", "n1", "r1"), { name: "Rubric", status: "normalizing" });
    const first = await claimWorkerJob(where, "judge");
    if (first.state !== "claimed") throw new Error("expected claim");
    const json = { "x-internal-secret": "test-internal-secret" };
    expect((await app.inject({ method: "POST", url: "/internal/jobs/job1/fail", headers: json, payload: { orgId: "o1", notebookId: "n1", error: "legacy" } })).statusCode).toBe(409);
    expect((await store.get(jobPath("o1", "n1", "job1")))?.status).toBe("running");
    expect((await app.inject({ method: "PATCH", url: "/internal/judge/rubric", headers: json, payload: { orgId: "o1", notebookId: "n1", rubricId: "r1", status: "ready" } })).statusCode).toBe(409);
    expect((await store.get(rubricPath("o1", "n1", "r1")))?.status).toBe("normalizing");
    await store.update(jobPath("o1", "n1", "job1"), { leaseExpiresAt: Date.now() - 1 });
    const current = await claimWorkerJob(where, "judge");
    if (current.state !== "claimed") throw new Error("expected replacement");
    expect((await app.inject({ method: "PATCH", url: "/internal/judge/rubric", headers: json, payload: { orgId: "o1", notebookId: "n1", rubricId: "r1", jobId: "job1", leaseId: first.leaseId, status: "ready" } })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/internal/judge/normalize-complete", headers: json, payload: { orgId: "o1", notebookId: "n1", jobId: "job1", rubricId: "r1", leaseId: first.leaseId } })).statusCode).toBe(409);
    expect((await store.get(jobPath("o1", "n1", "job1")))?.status).toBe("running");
    expect((await app.inject({ method: "PATCH", url: "/internal/judge/rubric", headers: json, payload: { orgId: "o1", notebookId: "n1", rubricId: "r1", jobId: "job1", leaseId: current.leaseId, status: "ready" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/internal/judge/normalize-complete", headers: json, payload: { orgId: "o1", notebookId: "n1", jobId: "job1", rubricId: "r1", leaseId: current.leaseId } })).statusCode).toBe(200);
    expect((await store.get(jobPath("o1", "n1", "job1")))?.status).toBe("succeeded");
    await app.close();
  });
});
