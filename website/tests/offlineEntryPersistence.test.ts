import "fake-indexeddb/auto";
import * as Y from "yjs";
import { describe, expect, it, vi } from "vitest";
import { openOfflineEntry } from "@/lib/notebook/offlineEntryPersistence";
import { clearOfflineEntries, readOfflineEntry, saveOfflineEntry } from "@/lib/notebook/offlineEntryCache";

describe("offline entry persistence", () => {
  it("restores a previously synced document and saves subsequent changes", async () => {
    const original = new Y.Doc();
    original.getText("body").insert(0, "online");
    await saveOfflineEntry({ accountId: "editor-a", documentName: "doc", update: Y.encodeStateAsUpdate(original), initialized: true, pending: false }, 0);
    const doc = new Y.Doc();
    const handle = await openOfflineEntry(doc, "editor-a", "doc", vi.fn());
    expect(handle.initialized).toBe(true);
    expect(doc.getText("body").toString()).toBe("online");
    doc.getText("body").insert(6, " offline");
    await handle.stop();
    const restored = new Y.Doc();
    const saved = (await readOfflineEntry("editor-a", "doc"))!;
    Y.applyUpdate(restored, saved.update);
    expect(restored.getText("body").toString()).toBe("online offline");
    expect(saved.pending).toBe(true);
  });

  it("does not hydrate a document that never finished its initial sync", async () => {
    const stale = new Y.Doc();
    stale.getText("body").insert(0, "partial");
    await saveOfflineEntry({ accountId: "editor-b", documentName: "doc", update: Y.encodeStateAsUpdate(stale), initialized: false, pending: true }, 0);
    const doc = new Y.Doc();
    const handle = await openOfflineEntry(doc, "editor-b", "doc", vi.fn());
    expect(handle.initialized).toBe(false);
    expect(doc.getText("body").toString()).toBe("");
    await handle.stop();
  });
  it("persists the first complete server state before allowing later recovery", async () => {
    const doc = new Y.Doc();
    const handle = await openOfflineEntry(doc, "editor-c", "doc", vi.fn());
    doc.getText("body").insert(0, "before sync");
    expect(await readOfflineEntry("editor-c", "doc")).toBeUndefined();
    handle.markInitialized();
    await handle.stop();
    const restored = new Y.Doc();
    const saved = (await readOfflineEntry("editor-c", "doc"))!;
    Y.applyUpdate(restored, saved.update);
    expect(saved.initialized).toBe(true);
    expect(restored.getText("body").toString()).toBe("before sync");
  });

  it("reports local write failures", async () => {
    const onError = vi.fn();
    const doc = new Y.Doc();
    const handle = await openOfflineEntry(doc, "editor-d", "doc", onError);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Storage full", "QuotaExceededError"); });
    handle.markInitialized();
    await handle.stop();
    expect(onError).toHaveBeenCalledOnce();
    put.mockRestore();
  });

  it("includes an earlier failed edit when a later save succeeds", async () => {
    const onError = vi.fn();
    const doc = new Y.Doc();
    const handle = await openOfflineEntry(doc, "editor-e", "doc", onError);
    handle.markInitialized();
    await handle.stop();
    const active = await openOfflineEntry(doc, "editor-e", "doc", onError);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Storage full", "QuotaExceededError"); });
    doc.getText("body").insert(0, "first");
    doc.getText("body").insert(5, " second");
    await active.stop();
    put.mockRestore();
    const restored = new Y.Doc();
    Y.applyUpdate(restored, (await readOfflineEntry("editor-e", "doc"))!.update);
    expect(restored.getText("body").toString()).toBe("first second");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("reports a stale writer after sign-out rather than recreating discarded edits", async () => {
    const doc = new Y.Doc();
    const onError = vi.fn();
    const handle = await openOfflineEntry(doc, "editor-f", "doc", onError);
    handle.markInitialized();
    await handle.stop();
    const otherTab = await openOfflineEntry(doc, "editor-f", "doc", onError);
    await clearOfflineEntries("editor-f", false);
    doc.getText("body").insert(0, "still in memory");
    await otherTab.stop();
    expect(onError).toHaveBeenCalledOnce();
    expect(doc.getText("body").toString()).toBe("still in memory");
    expect(await readOfflineEntry("editor-f", "doc")).toBeUndefined();
  });

  it("does not report a failed queued write as flushed", async () => {
    const doc = new Y.Doc();
    const onError = vi.fn();
    const handle = await openOfflineEntry(doc, "flush-error", "doc", onError);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Storage full", "QuotaExceededError"); });
    handle.markInitialized();
    await expect(handle.flush()).rejects.toThrow("Storage full");
    put.mockRestore();
    doc.getText("body").insert(0, "retry");
    await expect(handle.flush()).resolves.toBeUndefined();
    await handle.stop();
  });

  it("reports locally saved only after the latest transaction completes", async () => {
    const doc = new Y.Doc();
    const statuses: string[] = [];
    const handle = await openOfflineEntry(doc, "editor-status", "doc", vi.fn(), (status) => statuses.push(status));
    handle.markInitialized();
    doc.getText("body").insert(0, "change");
    expect(statuses).toEqual(["saving", "saving"]);
    await handle.flush();
    expect(statuses).toEqual(["saving", "saving", "saved"]);
    await handle.stop();
  });

  it("merges an offline edit after reload with a concurrent remote edit", async () => {
    const server = new Y.Doc();
    server.getText("body").insert(0, "base");
    const original = new Y.Doc();
    Y.applyUpdate(original, Y.encodeStateAsUpdate(server));
    const first = await openOfflineEntry(original, "merge-user", "doc", vi.fn());
    first.markInitialized();
    await first.flush();
    original.getText("body").insert(4, " local");
    await first.stop();
    server.getText("body").insert(4, " remote");
    const reloaded = new Y.Doc();
    const second = await openOfflineEntry(reloaded, "merge-user", "doc", vi.fn());
    expect(second.initialized).toBe(true);
    Y.applyUpdate(reloaded, Y.encodeStateAsUpdate(server));
    Y.applyUpdate(server, Y.encodeStateAsUpdate(reloaded));
    expect(server.getText("body").toString()).toContain("local");
    expect(server.getText("body").toString()).toContain("remote");
    expect(server.getText("body").toString()).toBe(reloaded.getText("body").toString());
    await second.stop();
  });

  it("only reports server confirmation for the exact durable local snapshot", async () => {
    const doc = new Y.Doc();
    const statuses: string[] = [];
    const handle = await openOfflineEntry(doc, "editor-confirm", "doc", vi.fn(), (status) => statuses.push(status));
    handle.markInitialized();
    await handle.flush();
    const oldSnapshot = Y.encodeStateAsUpdate(doc);
    doc.getText("body").insert(0, "new");
    await handle.flush();
    expect(await handle.confirm(oldSnapshot)).toBe(false);
    expect(statuses).not.toContain("confirmed");
    expect(await handle.confirm(Y.encodeStateAsUpdate(doc))).toBe(true);
    expect(statuses.at(-1)).toBe("confirmed");
    await handle.stop();
  });

});
