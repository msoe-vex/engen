import "fake-indexeddb/auto";
import * as Y from "yjs";
import { describe, expect, it, vi } from "vitest";
import { confirmOfflineEntry, clearOfflineEntries, deleteOfflineEntry, listOfflineEntries, offlineAccountGeneration, readOfflineEntry, readOfflineNotebook, saveOfflineEntry, saveOfflineNotebook } from "@/lib/notebook/offlineEntryCache";

describe("offline entry recovery storage", () => {
  it("persists updates and separates accounts sharing a document", async () => {
    const alice = new Y.Doc();
    alice.getText("body").insert(0, "Alice");
    const bob = new Y.Doc();
    bob.getText("body").insert(0, "Bob");
    await saveOfflineEntry({ accountId: "alice", documentName: "entry", update: Y.encodeStateAsUpdate(alice), initialized: true, pending: true }, 0);
    await saveOfflineEntry({ accountId: "bob", documentName: "entry", update: Y.encodeStateAsUpdate(bob), initialized: true, pending: false }, 0);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, (await readOfflineEntry("alice", "entry"))!.update);
    expect(restored.getText("body").toString()).toBe("Alice");
    expect((await readOfflineEntry("alice", "entry"))?.pending).toBe(true);
    expect((await listOfflineEntries("bob")).map((item) => item.accountId)).toEqual(["bob"]);
    await deleteOfflineEntry("alice", "entry");
    expect(await readOfflineEntry("alice", "entry")).toBeUndefined();
    expect(await readOfflineEntry("bob", "entry")).toBeDefined();
  });

  it("atomically merges concurrent tabs without clearing pending or initialized flags", async () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.getText("body").insert(0, "A");
    b.getText("body").insert(0, "B");
    const base = { accountId: "concurrent", documentName: "doc" };
    await Promise.all([
      saveOfflineEntry({ ...base, update: Y.encodeStateAsUpdate(a), initialized: true, pending: true }, 0),
      saveOfflineEntry({ ...base, update: Y.encodeStateAsUpdate(b), initialized: false, pending: false }, 0),
    ]);
    const saved = (await readOfflineEntry(base.accountId, base.documentName))!;
    const restored = new Y.Doc();
    Y.applyUpdate(restored, saved.update);
    expect(restored.getText("body").toString().split("").sort().join("")).toBe("AB");
    expect(saved.pending).toBe(true);
    expect(saved.initialized).toBe(true);
  });

  it("does not replace a valid update if a later update is corrupt", async () => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, "safe");
    const entry = { accountId: "corrupt", documentName: "doc", update: Y.encodeStateAsUpdate(doc), initialized: true, pending: true };
    await saveOfflineEntry(entry, 0);
    await expect(saveOfflineEntry({ ...entry, update: new Uint8Array([255]) }, 0)).rejects.toThrow();
    const restored = new Y.Doc();
    Y.applyUpdate(restored, (await readOfflineEntry(entry.accountId, entry.documentName))!.update);
    expect(restored.getText("body").toString()).toBe("safe");
  });

  it("reports a failed storage write", async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Storage full", "QuotaExceededError"); });
    await expect(saveOfflineEntry({ accountId: "alice", documentName: "entry", update: Y.encodeStateAsUpdate(new Y.Doc()), initialized: true, pending: true }, 0)).rejects.toThrow("Storage full");
    put.mockRestore();
  });

  it("clears synced copies while preserving pending edits and other accounts", async () => {
    const update = Y.encodeStateAsUpdate(new Y.Doc());
    await saveOfflineEntry({ accountId: "signout", documentName: "synced", update, initialized: true, pending: false }, 0);
    await saveOfflineEntry({ accountId: "signout", documentName: "pending", update, initialized: true, pending: true }, 0);
    await saveOfflineEntry({ accountId: "other-account", documentName: "doc", update, initialized: true, pending: false }, 0);
    await clearOfflineEntries("signout", true);
    expect((await listOfflineEntries("signout")).map((entry) => entry.documentName)).toEqual(["pending"]);
    expect(await readOfflineEntry("other-account", "doc")).toBeDefined();
    await clearOfflineEntries("signout", false);
    expect(await listOfflineEntries("signout")).toEqual([]);
    expect(await readOfflineEntry("other-account", "doc")).toBeDefined();
  });

  it("retains metadata only for notebooks with pending recovery on keep", async () => {
    const update = Y.encodeStateAsUpdate(new Y.Doc());
    const accountId = "keep-metadata";
    const generation = await offlineAccountGeneration(accountId);
    for (const notebookId of ["pending", "synced"]) {
      await saveOfflineNotebook({ accountId, orgId: "org", notebookId, notebook: {}, entries: {} }, generation);
      await saveOfflineEntry({ accountId, documentName: `org:org:notebook:${notebookId}:entry:e`, update, initialized: true, pending: notebookId === "pending" }, generation);
    }
    await clearOfflineEntries(accountId, true);
    expect(await readOfflineNotebook(accountId, "org", "pending")).toBeDefined();
    expect(await readOfflineNotebook(accountId, "org", "synced")).toBeUndefined();
  });

  it("prevents another tab from recreating discarded data after sign-out", async () => {
    const accountId = "fenced-account";
    const documentName = "doc";
    const update = Y.encodeStateAsUpdate(new Y.Doc());
    const generation = await offlineAccountGeneration(accountId);
    await saveOfflineEntry({ accountId, documentName, update, pending: true, initialized: true }, generation);
    await clearOfflineEntries(accountId, false);
    await expect(saveOfflineEntry({ accountId, documentName, update, pending: true, initialized: true }, generation)).rejects.toThrow("session ended");
    expect(await readOfflineEntry(accountId, documentName)).toBeUndefined();
    expect(await offlineAccountGeneration(accountId)).toBe(generation + 1);
  });

  it("does not resurrect data when cleanup races a queued write", async () => {
    const accountId = "race-account";
    const documentName = "doc";
    const update = Y.encodeStateAsUpdate(new Y.Doc());
    const generation = await offlineAccountGeneration(accountId);
    const results = await Promise.allSettled([
      clearOfflineEntries(accountId, false),
      saveOfflineEntry({ accountId, documentName, update, pending: true, initialized: true }, generation),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(await readOfflineEntry(accountId, documentName)).toBeUndefined();
  });

  it("only clears pending for an exact durable snapshot, including deletions", async () => {
    const doc = new Y.Doc();
    const text = doc.getText("body");
    text.insert(0, "AB");
    const accountId = "confirmed-account";
    const documentName = "doc";
    const entry = { accountId, documentName, initialized: true, pending: true };
    await saveOfflineEntry({ ...entry, update: Y.encodeStateAsUpdate(doc) }, 0);
    const older = Y.encodeStateAsUpdate(doc);
    text.delete(1, 1);
    const current = Y.encodeStateAsUpdate(doc);
    await saveOfflineEntry({ ...entry, update: current }, 0);
    expect(await confirmOfflineEntry(accountId, documentName, 0, older)).toBe(false);
    expect((await readOfflineEntry(accountId, documentName))?.pending).toBe(true);
    expect(await confirmOfflineEntry(accountId, documentName, 0, current)).toBe(true);
    expect((await readOfflineEntry(accountId, documentName))?.pending).toBe(false);
  });

  it("keeps notebook metadata account scoped and fences it on sign-out", async () => {
    const accountId = "metadata-account";
    const notebook = { accountId, orgId: "org", notebookId: "nb", notebook: { name: "Example" }, entries: { a: { title: "Entry" } } };
    const generation = await offlineAccountGeneration(accountId);
    await saveOfflineNotebook(notebook, generation);
    expect(await readOfflineNotebook(accountId, "org", "nb")).toEqual(notebook);
    expect(await readOfflineNotebook("another-account", "org", "nb")).toBeUndefined();
    await clearOfflineEntries(accountId, false);
    expect(await readOfflineNotebook(accountId, "org", "nb")).toBeUndefined();
    await expect(saveOfflineNotebook(notebook, generation)).rejects.toThrow("session ended");
  });

  it("rejects missing account or document identities", async () => {
    expect(() => readOfflineEntry("", "entry")).toThrow("account and document");
    await expect(listOfflineEntries("")).rejects.toThrow("account");
  });
});
