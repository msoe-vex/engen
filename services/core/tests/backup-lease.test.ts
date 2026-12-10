import { afterEach, describe, expect, it } from "vitest";
import { jobLockPath, jobPath, type DocumentBatchOp, type DocumentData } from "@engineering-notebook/shared";
import { setDocumentStore, type CoreDocumentStore, type DocumentTransaction } from "../src/db/documentStore.js";
import { claimBackupExport, finishBackupExport, releaseBackupLease, renewBackupLease } from "../src/jobs/backupLease.js";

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
  async query() { return []; }
  async batch(_ops: DocumentBatchOp[]) { throw new Error("not used"); }
}

afterEach(() => setDocumentStore(null));

describe("backup job lease", () => {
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
