import { afterEach, describe, expect, it } from "vitest";
import { jobLockPath, jobPath, judgmentPath, type DocumentBatchOp, type DocumentData, type DocumentQueryOpts } from "@engineering-notebook/shared";
import { setDocumentStore, type CoreDocumentStore, type DocumentTransaction } from "../src/db/documentStore.js";
import { claimBackupExport, finishBackupExport, releaseBackupLease, renewBackupLease } from "../src/jobs/backupLease.js";
import { enqueueNotebookJob } from "../src/jobs/enqueueJob.js";
import { completeJob, failJob, failJobAfterCreate, updateJobProgress } from "../src/jobs/jobStore.js";
import { dispatchOutboxEntry, outboxPath, reconcileDispatchOutbox } from "../src/jobs/dispatchOutbox.js";
import { claimWorkerJob, checkWorkerLease, releaseWorkerLease, renewWorkerLease } from "../src/jobs/workerLease.js";
import { completeLeasedJudgment, failLeasedWorkerJob } from "../src/jobs/leasedOutcomes.js";

class TestStore implements CoreDocumentStore {
  data = new Map<string, DocumentData>();
  private pending = Promise.resolve();
  async runTransaction<T>(callback: (tx: DocumentTransaction) => Promise<T>): Promise<T> {
    const previous = this.pending;
    let release!: () => void;
    this.pending = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); } finally { release(); }
  }
  async get(path: string) { return this.data.get(path) || null; }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) { this.data.set(path, { ...(opts?.merge ? this.data.get(path) : {}), ...data }); }
  async update(path: string, data: DocumentData) { await this.set(path, data, { merge: true }); }
  async delete(path: string) { this.data.delete(path); }
  async query(collection: string, opts?: DocumentQueryOpts) {
    return [...this.data.entries()].filter(([key, value]) => key.startsWith(`${collection}/`) &&
      (opts?.where || []).every((clause) => clause.op === "<=" && Number(value[clause.field]) <= Number(clause.value)))
      .map(([key, value]) => ({ ...value, id: key.slice(collection.length + 1) }))
      .sort((a, b) => Number(a.nextAttemptAt) - Number(b.nextAttemptAt)).slice(0, opts?.limit);
  }
  async batch(_ops: DocumentBatchOp[]) { throw new Error("not used"); }
}

afterEach(() => setDocumentStore(null));

async function seedTenant(store: TestStore) {
  await store.set("org/org", { name: "Org" });
  await store.set("org/org/member/user", { uid: "user", role: "owner" });
  await store.set("org/org/notebook/notebook", { name: "Notebook" });
}

describe("backup job lease", () => {
  it("does not let a stale judge fail a result or persist credential-bearing errors", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    await seedTenant(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    const job = jobPath("org", "notebook", "job");
    const judgment = judgmentPath("org", "notebook", "j1");
    const lock = jobLockPath("org", "notebook", "judge", "rubric");
    await store.set(job, { ...where, type: "judge", status: "queued", resourceKey: "rubric", createdBy: "user", payload: { phase: "score", judgmentId: "j1" } });
    await store.set(lock, { jobId: "job" });
    await store.set(judgment, { rubricId: "r1", status: "running" });
    const first = await claimWorkerJob(where, "judge");
    if (first.state !== "claimed") throw new Error("expected claim");
    await store.update(job, { leaseExpiresAt: Date.now() - 1 });
    const current = await claimWorkerJob(where, "judge");
    if (current.state !== "claimed") throw new Error("expected replacement");
    expect(await failLeasedWorkerJob(where, "judge", first.leaseId, "secret-key")).toBe("conflict");
    expect((await store.get(judgment))?.status).toBe("running");
    expect(await failLeasedWorkerJob(where, "judge", current.leaseId, "secret-key")).toBe("failed");
    expect((await store.get(judgment))?.status).toBe("failed");
    expect(JSON.stringify([...store.data.values()])).not.toContain("secret-key");
    expect(await failLeasedWorkerJob(where, "judge", first.leaseId, "late")).toBe("finished");
  });
  it("commits only the active judge lease and preserves the result on redelivery", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    await seedTenant(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    const job = jobPath(where.orgId, where.notebookId, where.jobId);
    const lock = jobLockPath(where.orgId, where.notebookId, "judge", "rubric");
    const judgment = judgmentPath(where.orgId, where.notebookId, "j1");
    await store.set(job, { ...where, type: "judge", status: "queued", resourceKey: "rubric", createdBy: "user", payload: { phase: "score", judgmentId: "j1" } });
    await store.set(lock, { jobId: "job" });
    await store.set(judgment, { rubricId: "r1", status: "running", totalPoints: 0 });
    const old = await claimWorkerJob(where, "judge");
    if (old.state !== "claimed") throw new Error("expected claim");
    await store.update(job, { leaseExpiresAt: Date.now() - 1 });
    const current = await claimWorkerJob(where, "judge");
    if (current.state !== "claimed") throw new Error("expected new claim");
    expect((await completeLeasedJudgment(where, old.leaseId, "j1", { totalPoints: 9 })).state).toBe("conflict");
    expect((await store.get(judgment))?.totalPoints).toBe(0);
    expect((await completeLeasedJudgment(where, current.leaseId, "j1", { rubricId: "other", totalPoints: 9 })).state).toBe("conflict");
    expect((await completeLeasedJudgment(where, current.leaseId, "j1", { totalPoints: 7, totalMaxPoints: 10 })).state).toBe("completed");
    expect((await store.get(judgment))?.totalPoints).toBe(7);
    expect((await store.get(job))?.status).toBe("succeeded");
    expect(await store.get(lock)).toBeNull();
    expect((await completeLeasedJudgment(where, current.leaseId, "j1", { totalPoints: 9 })).state).toBe("finished");
    expect((await store.get(judgment))?.totalPoints).toBe(7);
  });

  it("does not publish a judgment after another job takes the lock", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    await seedTenant(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    await store.set(jobPath("org", "notebook", "job"), { ...where, type: "judge", status: "queued", resourceKey: "rubric", createdBy: "user", payload: { phase: "score", judgmentId: "j1" } });
    await store.set(jobLockPath("org", "notebook", "judge", "rubric"), { jobId: "new" });
    await store.set(judgmentPath("org", "notebook", "j1"), { rubricId: "r1", status: "running" });
    const claim = await claimWorkerJob(where, "judge");
    if (claim.state !== "claimed") throw new Error("expected claim");
    expect((await completeLeasedJudgment(where, claim.leaseId, "j1", {})).state).toBe("conflict");
    expect((await store.get(jobLockPath("org", "notebook", "judge", "rubric")))?.jobId).toBe("new");
  });
  it.each(["compile", "judge", "backup.export"] as const)("enforces worker type and expiry for %s leases", async (type) => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    await store.set(key, { type, status: "queued", resourceKey: "notebook" });
    const wrongType = type === "compile" ? "judge" : "compile";
    expect((await claimWorkerJob(where, wrongType)).state).toBe("missing");
    const claim = await claimWorkerJob(where, type);
    if (claim.state !== "claimed") throw new Error("expected claim");
    expect(await checkWorkerLease(where, type, claim.leaseId)).not.toBeNull();
    expect(await renewWorkerLease(where, wrongType, claim.leaseId, 1, "working")).toBe(false);
    await store.update(key, { leaseExpiresAt: Date.now() - 1 });
    expect(await checkWorkerLease(where, type, claim.leaseId)).toBeNull();
    expect(await releaseWorkerLease(where, type, claim.leaseId)).toBe(false);
    expect((await claimWorkerJob(where, type)).state).toBe("claimed");
  });

  it("recovers a queued dispatch after task creation fails", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    let available = false;
    const sent: unknown[] = [];
    const dispatch = { usesOutbox: true, supports: () => true, enqueue: async (job: unknown) => {
      if (!available) throw new Error("unavailable");
      sent.push(job);
    } };
    const result = await enqueueNotebookJob({ orgId: "org", notebookId: "notebook", type: "compile", resourceKey: "notebook", createdBy: "user", payload: { option: "saved on job" }, dispatch });
    if (!result.ok) throw new Error("expected accepted job");
    const key = outboxPath(result.job.jobId);
    expect(await store.get(key)).toMatchObject({ attempts: 1 });
    expect(JSON.stringify(await store.get(key))).not.toContain("saved on job");
    await store.update(key, { nextAttemptAt: 0 });
    available = true;
    expect(await reconcileDispatchOutbox(dispatch)).toEqual({ examined: 1, sent: 1 });
    expect(sent).toHaveLength(1);
    expect(await store.get(key)).toMatchObject({ attempts: 2, claimId: null });
    expect((await store.get(jobPath("org", "notebook", result.job.jobId)))?.status).toBe("queued");
  });

  it("refuses ephemeral credentials before storing an outbox job", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const dispatch = { usesOutbox: true, supports: () => true, enqueue: async () => {} };
    const result = await enqueueNotebookJob({ orgId: "org", notebookId: "notebook", type: "judge", resourceKey: "notebook", createdBy: "user", dispatchPayload: { byok: { apiKey: "secret" } }, dispatch });
    expect(result).toMatchObject({ ok: false, code: "job_credentials_unavailable" });
    expect(store.data.size).toBe(0);
  });

  it("keeps judge credentials out of jobs and outbox and removes a conflicting reservation", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const saved = new Map<string, unknown>();
    const removed: string[] = [];
    const credentialStore = {
      async put(id: string, credential: unknown) { saved.set(id, credential); },
      async get() { return null; },
      async delete(id: string) { removed.push(id); saved.delete(id); },
    };
    const dispatch = { usesOutbox: true, supports: () => true, enqueue: async () => { throw new Error("offline"); } };
    const opts = { orgId: "org", notebookId: "notebook", type: "judge", resourceKey: "notebook", createdBy: "user", dispatchPayload: { byok: { provider: "openai", apiKey: "private-key", model: "model" } }, credentialStore, dispatch };
    const first = await enqueueNotebookJob(opts);
    const second = await enqueueNotebookJob(opts);
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, status: 409 });
    expect(saved.size).toBe(1);
    expect(removed).toHaveLength(1);
    expect(JSON.stringify([...store.data.values()])).not.toContain("private-key");
    if (first.ok) expect((await store.get(jobPath("org", "notebook", first.job.jobId)))?.credentialExpiresAtMs).toBeGreaterThan(Date.now());
  });

  it("keeps an expiring credential when a reservation result is ambiguous", async () => {
    const store = new TestStore();
    const transaction = store.runTransaction.bind(store);
    store.runTransaction = async (callback) => { await transaction(callback); throw new Error("connection lost after commit"); };
    setDocumentStore(store);
    const saved = new Map<string, unknown>();
    const credentialStore = {
      async put(id: string, credential: unknown) { saved.set(id, credential); },
      async get() { return null; },
      async delete(id: string) { saved.delete(id); },
    };
    const dispatch = { usesOutbox: true, supports: () => true, enqueue: async () => {} };
    await expect(enqueueNotebookJob({ orgId: "org", notebookId: "notebook", type: "judge", resourceKey: "notebook", createdBy: "user", dispatchPayload: { byok: { provider: "openai", apiKey: "private-key", model: "model" } }, credentialStore, dispatch })).rejects.toThrow("connection lost");
    expect(saved.size).toBe(1);
    expect([...store.data.keys()].some((key) => key.startsWith("jobDispatchOutbox/"))).toBe(true);
  });

  it("fails a queued job after exhausted outbox attempts", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const key = outboxPath("job");
    const job = jobPath("org", "notebook", "job");
    const lock = jobLockPath("org", "notebook", "compile", "notebook");
    await store.set(key, { version: 1, jobId: "job", orgId: "org", notebookId: "notebook", type: "compile", nextAttemptAt: 0, attempts: 19 });
    await store.set(job, { type: "compile", status: "queued", resourceKey: "notebook" });
    await store.set(lock, { jobId: "job" });
    const dispatch = { supports: () => true, enqueue: async () => { throw new Error("unavailable"); } };
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("pending");
    expect(await store.get(key)).toBeNull();
    expect((await store.get(job))?.status).toBe("failed");
    expect((await store.get(job))?.error).toBe("Job delivery was exhausted. Please try again.");
    expect(await store.get(lock)).toBeNull();
  });

  it("keeps outbox intent while a lease is live and redispatches after release or expiry", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    const key = outboxPath("job");
    const job = jobPath(where.orgId, where.notebookId, where.jobId);
    await store.set(key, { version: 1, jobId: "job", orgId: "org", notebookId: "notebook", type: "compile", nextAttemptAt: 0, attempts: 1 });
    await store.set(job, { type: "compile", status: "queued", resourceKey: "notebook" });
    let delivered = 0;
    const dispatch = { supports: () => true, enqueue: async () => { delivered++; } };
    const claim = await claimWorkerJob(where, "compile");
    if (claim.state !== "claimed") throw new Error("expected claim");
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("ignored");
    expect(delivered).toBe(0);
    expect(await store.get(key)).toMatchObject({ attempts: 1, claimId: null });
    expect(await releaseWorkerLease(where, "compile", claim.leaseId)).toBe(true);
    await store.update(key, { nextAttemptAt: 0 });
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("sent");
    expect(delivered).toBe(1);
    const again = await claimWorkerJob(where, "compile");
    if (again.state !== "claimed") throw new Error("expected replacement claim");
    await store.update(job, { leaseExpiresAt: Date.now() - 1 });
    await store.update(key, { nextAttemptAt: 0 });
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("sent");
    expect(delivered).toBe(2);
    expect(await store.get(key)).not.toBeNull();
    await store.update(job, { status: "succeeded" });
    await store.update(key, { nextAttemptAt: 0 });
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("ignored");
    expect(await store.get(key)).toBeNull();
  });

  it("allows only one active dispatch claim and recovers an expired claim", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const key = outboxPath("job");
    await store.set(key, { version: 1, jobId: "job", orgId: "org", notebookId: "notebook", type: "compile", nextAttemptAt: 0, attempts: 0 });
    await store.set(jobPath("org", "notebook", "job"), { status: "queued", type: "compile" });
    let release!: () => void;
    let markStarted!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const dispatch = { supports: () => true, enqueue: async () => { markStarted(); await blocked; } };
    const first = dispatchOutboxEntry("job", dispatch);
    await started;
    expect(await dispatchOutboxEntry("job", dispatch)).toBe("ignored");
    await store.update(key, { nextAttemptAt: 0 });
    let finishSecond!: () => void;
    let secondStarted!: () => void;
    const secondBlocked = new Promise<void>((resolve) => { finishSecond = resolve; });
    const secondReady = new Promise<void>((resolve) => { secondStarted = resolve; });
    const second = dispatchOutboxEntry("job", { supports: () => true, enqueue: async () => { secondStarted(); await secondBlocked; } });
    await secondReady;
    release();
    expect(await first).toBe("sent");
    expect(await store.get(key)).not.toBeNull();
    finishSecond();
    expect(await second).toBe("sent");
    expect(await store.get(key)).not.toBeNull();
  });

  it("dispatches only one job when concurrent requests target the same resource", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    let delivered = 0;
    const dispatch = { supports: () => true, enqueue: async () => { delivered++; } };
    const opts = { orgId: "org", notebookId: "notebook", type: "backup.export", resourceKey: "notebook", createdBy: "user", dispatch };
    const outcomes = await Promise.all(Array.from({ length: 12 }, () => enqueueNotebookJob(opts)));
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.ok && outcome.status === 409)).toHaveLength(11);
    expect(delivered).toBe(1);
  });

  it("does not remove another job's lock when an older dispatch fails", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "old", type: "compile", resourceKey: "notebook" };
    const lock = jobLockPath(where.orgId, where.notebookId, where.type, where.resourceKey);
    await store.set(jobPath(where.orgId, where.notebookId, where.jobId), { status: "queued" });
    await store.set(lock, { jobId: "new" });
    await failJobAfterCreate({ ...where, error: "dispatch failed" });
    expect((await store.get(lock))?.jobId).toBe("new");
  });

  it("ignores progress for a terminal job and does not recreate its lock", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "old" };
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const lock = jobLockPath(where.orgId, where.notebookId, "compile", "notebook");
    await store.set(key, { status: "succeeded", type: "compile", resourceKey: "notebook", progress: 100 });
    await store.set(lock, { jobId: "new", status: "queued" });
    await updateJobProgress({ ...where, progress: 40 });
    expect((await store.get(key))?.progress).toBe(100);
    expect(await store.get(lock)).toEqual({ jobId: "new", status: "queued" });
  });

  it("preserves a terminal result and a newer lock across late completions", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "old" };
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const lock = jobLockPath(where.orgId, where.notebookId, "compile", "notebook");
    await store.set(key, { status: "running", type: "compile", resourceKey: "notebook" });
    await store.set(lock, { jobId: "new", status: "queued" });
    await completeJob({ ...where, result: { exportId: "first" } });
    await failJob({ ...where, error: "late error" });
    expect((await store.get(key))?.status).toBe("succeeded");
    expect((await store.get(key))?.result).toEqual({ exportId: "first" });
    expect((await store.get(lock))?.jobId).toBe("new");
  });

  it("prevents concurrent deliveries and stale workers from publishing", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    const key = jobPath(where.orgId, where.notebookId, where.jobId);
    const lock = jobLockPath(where.orgId, where.notebookId, "backup.export", "notebook");
    await store.set(key, { type: "backup.export", status: "queued", resourceKey: "notebook" });
    await store.set(lock, { jobId: "job" });
    const first = await claimBackupExport(where);
    expect(first.state).toBe("claimed");
    if (first.state !== "claimed") throw new Error("expected claim");
    expect((await claimBackupExport(where)).state).toBe("busy");
    expect(await renewBackupLease(where, first.leaseId, 50, "Working")).toBe(true);
    await store.update(key, { leaseExpiresAt: Date.now() - 1 });
    const second = await claimBackupExport(where);
    if (second.state !== "claimed") throw new Error("expected replacement claim");
    expect(await finishBackupExport(where, first.leaseId, { artifactKey: "stale", expiresAt: "later" })).toBe(false);
    expect(await finishBackupExport(where, second.leaseId, { artifactKey: "correct", expiresAt: "later" })).toBe(true);
    expect((await store.get(key))?.artifactKey).toBe("correct");
    expect(await store.get(lock)).toBeNull();
    expect((await claimBackupExport(where)).state).toBe("finished");
  });

  it("releases a transient failure for retry without releasing a different lease", async () => {
    const store = new TestStore();
    setDocumentStore(store);
    const where = { orgId: "org", notebookId: "notebook", jobId: "job" };
    await store.set(jobPath(where.orgId, where.notebookId, where.jobId), { type: "backup.export", status: "queued", resourceKey: "notebook" });
    const claim = await claimBackupExport(where);
    if (claim.state !== "claimed") throw new Error("expected claim");
    expect(await releaseBackupLease(where, "other")).toBe(false);
    expect(await releaseBackupLease(where, claim.leaseId)).toBe(true);
    expect((await claimBackupExport(where)).state).toBe("claimed");
  });
});
