import { afterEach, describe, expect, it } from "vitest";
import { assetPath, entryPath, gcsKeys, jobLockPath, jobPath, notebookPath, type DocumentBatchOp, type DocumentData, type DocumentQueryOpts } from "@engineering-notebook/shared";
import { applyBackupImport, storeImportedAsset, storeImportedContent } from "../src/backup/applyImport.js";
import { setDocumentStore, type CoreDocumentStore, type DocumentTransaction } from "../src/db/documentStore.js";
import { MemoryStorage } from "../src/storage/storagePort.js";

class TestStore implements CoreDocumentStore {
  data = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (tx: DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }
  async get(path: string) { return this.data.get(path) || null; }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) { this.data.set(path, { ...(opts?.merge ? this.data.get(path) : {}), ...data }); }
  async update(path: string, data: DocumentData) { await this.set(path, data, { merge: true }); }
  async delete(path: string) { this.data.delete(path); }
  async query(_collection: string, _opts?: DocumentQueryOpts) { return []; }
  async batch(_ops: DocumentBatchOp[]) { throw new Error("not used"); }
}

afterEach(() => setDocumentStore(null));

const lease = { orgId: "org", notebookId: "notebook", jobId: "job", leaseId: "lease" };
const document = { type: "doc", content: [] };

async function setup() {
  const store = new TestStore();
  setDocumentStore(store);
  await store.set(jobPath("org", "notebook", "job"), { ...lease, type: "backup.import", status: "running", resourceKey: "notebook", leaseExpiresAt: Date.now() + 60_000 });
  await store.set(jobLockPath("org", "notebook", "backup.import", "notebook"), { jobId: "job" });
  return { store, storage: new MemoryStorage(), base: { ...lease, createdBy: "user", notebook: {}, members: {}, assetIdMap: {} } };
}

describe("backup import apply", () => {
  it("restores editable metadata and remapped assets without deleting other entries", async () => {
    const { store, storage, base } = await setup();
    await store.set(notebookPath("org", "notebook"), { name: "Old", access: { mode: "org" } });
    await store.set(entryPath("org", "notebook", "keep"), { title: "Keep me", createdAt: "2026-01-01T00:00:00.000Z" });
    const assetId = await storeImportedAsset({ ...lease, contentType: "image/png", bytes: Buffer.from("png"), storage });
    await storeImportedContent({ ...lease, entryId: "e1", document, storage });
    expect(await store.get(assetPath("org", "notebook", assetId))).toBeNull();
    expect(await applyBackupImport({
      ...base, storage,
      notebook: { name: "Imported", title: "Title", folders: {}, phases: {}, logoAssetId: "old" },
      members: { m1: { name: "Ada", role: "Lead", order: 1 } },
      entries: { e1: { title: "Entry", authors: ["Ada"], phase: null, date: "2026-01-02", folderId: null, order: 1, createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z", tags: [{ name: "Build", key: "build" }], assetIds: ["old"] } },
      assetIdMap: { old: assetId },
    })).toBe(true);
    expect(await store.get(notebookPath("org", "notebook"))).toMatchObject({ name: "Imported", title: "Title", logoAssetId: assetId, access: { mode: "org" } });
    expect(await store.get(entryPath("org", "notebook", "keep"))).toMatchObject({ title: "Keep me" });
    const entry = await store.get(entryPath("org", "notebook", "e1"));
    expect(entry).toMatchObject({ title: "Entry", assetIds: [assetId], tags: [{ name: "Build", key: "build" }], tipTapRev: 1 });
    expect(JSON.parse(String(await storage.getObject(String(entry?.tipTapGcsPath))))).toEqual(document);
    expect(await store.get(assetPath("org", "notebook", assetId))).toMatchObject({ byteSize: 3, createdBy: "user" });
    expect(await store.get(jobPath("org", "notebook", "job"))).toMatchObject({ status: "succeeded" });
  });

  it("leaves the notebook untouched when any part of the import is invalid or stale", async () => {
    const { store, storage, base } = await setup();
    const oldKey = gcsKeys.tipTap("org", "notebook", "e1");
    await store.set(notebookPath("org", "notebook"), { name: "Old" });
    await store.set(entryPath("org", "notebook", "e1"), { title: "Before", tipTapGcsPath: oldKey });
    await storage.putObject(oldKey, "before");
    await storeImportedContent({ ...lease, entryId: "e1", document, storage });
    const before = structuredClone(store.data);
    const attempt = { ...base, storage, notebook: { name: "After" }, entries: { e1: { title: "After" }, e2: { title: "Second" } } };

    await expect(applyBackupImport(attempt)).rejects.toThrow("content is missing");
    await storeImportedContent({ ...lease, entryId: "e2", document, storage });
    await expect(applyBackupImport({ ...attempt, entries: { e1: { title: "After" }, e2: {} } })).rejects.toThrow("Invalid imported entry");
    expect(await applyBackupImport({ ...attempt, leaseId: "lease", jobId: "other" })).toBe(false);
    expect(store.data).toEqual(before);
    expect(String(await storage.getObject(oldKey))).toBe("before");

    expect(await applyBackupImport(attempt)).toBe(true);
    expect(await storage.exists(oldKey)).toBe(false);
  });
});
