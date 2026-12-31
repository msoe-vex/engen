import { afterEach, describe, expect, it } from "vitest";
import { compileExportPath, parseBackupImportOptions, assetPath, entryPath, gcsKeys, jobLockPath, jobPath, notebookPath, type DocumentBatchOp, type DocumentData, type DocumentQueryOpts } from "@engineering-notebook/shared";
import { applyBackupImport, storeImportedAsset, storeImportedContent, storeImportedPdf } from "../src/backup/applyImport.js";
import { setDocumentStore, type CoreDocumentStore, type DocumentTransaction } from "../src/db/documentStore.js";
import { deleteCompileExport } from "../src/compile/recordCompileExport.js";
import { MemoryStorage } from "../src/storage/storagePort.js";

class TestStore implements CoreDocumentStore {
  data = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (tx: DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }
  async get(path: string) { return this.data.get(path) || null; }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) { this.data.set(path, { ...(opts?.merge ? this.data.get(path) : {}), ...data }); }
  async update(path: string, data: DocumentData) { await this.set(path, data, { merge: true }); }
  async delete(path: string) { this.data.delete(path); }
  async query(collection: string, _opts?: DocumentQueryOpts) { return [...this.data].filter(([key]) => key.startsWith(`${collection}/`)).map(([key, value]) => ({ ...value, id: key.slice(collection.length + 1) })); }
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
  return { store, storage: new MemoryStorage(), base: { ...lease, createdBy: "user", notebook: {}, members: {}, assetIdMap: {}, options: parseBackupImportOptions({ conflict: "replace" }) } };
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

  it("restores a trashed entry on replace and resets its editor state", async () => {
    const { store, storage, base } = await setup();
    const yjs = `${gcsKeys.yjs("org", "notebook", "e1")}.snapshot-old`;
    await store.set(notebookPath("org", "notebook"), { name: "N" });
    await store.set(entryPath("org", "notebook", "e1"), { title: "Old", deletedAt: "2026-01-01", yjsGcsPath: yjs, yjsRev: 4, commentCount: 2 });
    await storage.putObject(yjs, "stale");
    await storeImportedContent({ ...lease, entryId: "e1", document, storage });
    const attempt = { ...base, storage, entries: { e1: { title: "New" } } };
    await expect(applyBackupImport({ ...attempt, options: parseBackupImportOptions({}) })).rejects.toThrow("added while importing");
    expect(await applyBackupImport(attempt)).toBe(true);
    const entry = await store.get(entryPath("org", "notebook", "e1"));
    expect(entry).toMatchObject({ title: "New", yjsRev: 0, contentGeneration: "lease", commentCount: 2 });
    expect(entry).not.toHaveProperty("deletedAt");
    expect(await storage.exists(yjs)).toBe(false);
    expect((await store.get(jobPath("org", "notebook", "job")))?.result).toMatchObject({ replaced: 1 });
  });

  it("keeps destination settings in an entries-only import", async () => {
    const { store, storage, base } = await setup();
    const folder = (name: string, parentId: string | null = null) => ({ name, parentId, order: 0 });
    await store.set(notebookPath("org", "notebook"), { name: "Mine", title: "Mine", folders: { top: folder("My top") }, phases: {} });
    await storeImportedContent({ ...lease, entryId: "e1", document, storage });
    await applyBackupImport({
      ...base, storage, options: parseBackupImportOptions({ mode: "entries" }),
      notebook: { name: "Theirs", title: "Theirs", compileSettings: { pageSize: "letter" }, folders: { top: folder("Top"), sub: folder("Sub", "top"), unused: folder("Unused") }, phases: { a: { name: "A" }, b: { name: "B" } } },
      entries: { e1: { title: "E", folderId: "sub", phase: "a" } },
    });
    const notebook = await store.get(notebookPath("org", "notebook"));
    expect(notebook).toMatchObject({ name: "Mine", title: "Mine" });
    expect(notebook).not.toHaveProperty("compileSettings");
    expect(notebook?.folders).toEqual({ sub: folder("Sub", "top") });
    expect(notebook?.phases).toEqual({ a: { name: "A" } });
  });

  it("restores chosen PDFs as imported versions within the limit", async () => {
    const { store, storage, base } = await setup();
    const pdf = (text: string) => Buffer.from(`%PDF-1.7 ${text} %%EOF`);
    await store.set(notebookPath("org", "notebook"), { name: "N", latestExportId: "mine" });
    await store.set(compileExportPath("org", "notebook", "mine"), { createdAt: "2026-01-01" });
    await storage.putObject(gcsKeys.exportPdf("org", "notebook", "mine"), pdf("mine"));
    await expect(storeImportedPdf({ ...lease, bytes: Buffer.from("nope"), storage })).rejects.toThrow("Invalid");
    const item = async (id: string, text: string) => ({ id, label: id, createdAt: "2026-02-01", sha256: "", stagedId: await storeImportedPdf({ ...lease, bytes: pdf(text), storage }) });
    const publications = [await item("dup", "mine"), await item("fresh", "fresh"), await item("unchosen", "other")];
    const attempt = { ...base, storage, entries: {}, publications, options: parseBackupImportOptions({ publicationIds: ["dup", "fresh"] }) };
    for (let i = 0; i < 9; i++) await store.set(compileExportPath("org", "notebook", `x${i}`), { createdAt: "2025-01-01", sha256: `x${i}` });
    await expect(applyBackupImport(attempt)).rejects.toThrow("Version limit");
    for (let i = 0; i < 9; i++) await store.delete(compileExportPath("org", "notebook", `x${i}`));
    expect(await applyBackupImport(attempt)).toBe(true);
    expect(await store.get(compileExportPath("org", "notebook", publications[1].stagedId))).toMatchObject({ imported: true, sourceId: "fresh", label: "fresh" });
    expect(await store.get(compileExportPath("org", "notebook", publications[0].stagedId))).toBeNull();
    expect(await store.get(compileExportPath("org", "notebook", publications[2].stagedId))).toBeNull();
    expect((await store.get(notebookPath("org", "notebook")))?.latestExportId).toBe("mine");
    expect((await deleteCompileExport({ orgId: "org", notebookId: "notebook", exportId: "mine", storage })).latestExportId).toBeNull();
  });
});
