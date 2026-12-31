import { createHash } from "node:crypto";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { importNotebookZip, isNewBackupArchive } from "../src/lib/export/zipV5";

describe("new backup import", () => {
  it("reads hashed asset blobs, keeps tags, and ignores publications", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({
      format: "engen-notebook-backup", archiveVersion: 1, notebookSchemaVersion: 5,
      exportedAt: "2026-01-01T00:00:00Z", notebook: "notebook.json", entriesDirectory: "entries/",
      assetsIndex: "assets/index.json", latexDirectory: "latex/", publications: ["publications/v1/publication.json"],
    }));
    zip.file("notebook.json", JSON.stringify({ schemaVersion: 5, name: "Notebook", folders: {}, entries: { entry: { title: "Entry", authors: [], phase: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", date: "2026-01-01", folderId: null, order: 0, assetIds: ["img"], tags: [{ key: "design", name: "Design" }] } } }));
    zip.file("entries/entry.json", JSON.stringify({ type: "doc", content: [] }));
    zip.file("assets/index.json", JSON.stringify({ img: { path: `assets/blobs/${sha256}.png`, sha256, byteSize: 3, contentType: "image/png" } }));
    zip.file(`assets/blobs/${sha256}.png`, bytes);
    zip.file("publications/v1/notebook.pdf", "%PDF-");
    const result = await importNotebookZip(await zip.generateAsync({ type: "arraybuffer" }), "org", "Notebook");
    expect(result.assets.img.bytes).toEqual(bytes);
    expect(result.assets.img.contentType).toBe("image/png");
    expect(Object.keys(result.assets)).toEqual(["img"]);
    expect(result.entries.entry.tags).toEqual([{ key: "design", name: "Design" }]);
  });

  it("rejects a new backup whose asset checksum does not match", async () => {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({
      format: "engen-notebook-backup", archiveVersion: 1, notebookSchemaVersion: 5,
      exportedAt: "2026-01-01T00:00:00Z", notebook: "notebook.json", entriesDirectory: "entries/",
      assetsIndex: "assets/index.json", latexDirectory: "latex/", publications: [],
    }));
    zip.file("notebook.json", JSON.stringify({ schemaVersion: 5, name: "Notebook", folders: {}, entries: {} }));
    zip.file("assets/index.json", JSON.stringify({ img: { path: "assets/blobs/abcd.png", sha256: "a".repeat(64), byteSize: 3, contentType: "image/png" } }));
    zip.file("assets/blobs/abcd.png", new Uint8Array([1, 2, 3]));
    await expect(importNotebookZip(await zip.generateAsync({ type: "arraybuffer" }), "org", "Notebook")).rejects.toThrow(/checksum/);
  });

  it("detects the new backup format without treating legacy ZIPs as worker imports", async () => {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({ format: "engen-notebook-backup" }));
    expect(await isNewBackupArchive(await zip.generateAsync({ type: "arraybuffer" }))).toBe(true);
    const legacy = new JSZip();
    legacy.file("notebook.v5.json", "{}");
    expect(await isNewBackupArchive(await legacy.generateAsync({ type: "arraybuffer" }))).toBe(false);
  });
});
