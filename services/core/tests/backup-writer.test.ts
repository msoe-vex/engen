import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseBackupManifest, type EntryMetadata, type NotebookSummary } from "../../../packages/shared/src/index.js";
import { writeBackup, type BackupSnapshot } from "../../backup/src/writeBackup.js";
import { readBackup } from "../../backup/src/readBackup.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const entry: EntryMetadata = {
  title: "Entry", authors: [], phase: null, createdAt: "2026-01-01", updatedAt: "2026-01-01",
  date: "2026-01-01", folderId: null, order: 0, assetIds: ["one", "two"],
  tags: [{ key: "design", name: "Design" }],
  tipTapGcsPath: "private/key", yjsGcsPath: "private/yjs",
};
const summary: NotebookSummary = {
  schemaVersion: 5, orgId: "org", name: "Notebook", folders: {}, updatedAt: "2026-01-01",
  access: { mode: "restricted", teamIds: ["private-team"], userIds: [] },
};
function snapshot(): BackupSnapshot {
  return {
    summary, entries: { entry, hidden: { ...entry, hidden: true } },
    documents: {
      entry: { type: "doc", content: [{ type: "image", attrs: { filePath: "cloud:one" } }] },
      hidden: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hidden text" }] }] },
    },
    members: {}, assets: { one: { contentType: "image/png", bytes: Buffer.from("same") }, two: { contentType: "image/png", bytes: Buffer.from("same") } },
    publications: [{ id: "version-1", label: "Saved", createdAt: "2026-01-01", pdf: Buffer.from("%PDF-1.7\n") }],
  };
}

describe("backup archive writer", () => {
  it("includes editable content, current source and saved PDFs with shared asset bytes", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
    const emoji = path.join(dir, "emoji.ttf");
    const license = path.join(dir, "license.txt");
    const outputPath = path.join(dir, "backup.zip");
    writeFileSync(emoji, "font");
    writeFileSync(license, "license");
    try {
      await writeBackup(snapshot(), { outputPath, templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license });
      const zip = await JSZip.loadAsync(readFileSync(outputPath));
      const manifest = parseBackupManifest(JSON.parse(await zip.file("manifest.json")!.async("string")));
      expect(manifest.publications).toEqual(["publications/version-1/publication.json"]);
      const notebook = JSON.parse(await zip.file("notebook.json")!.async("string"));
      expect(notebook).not.toHaveProperty("access");
      expect(notebook.entries.entry.tags).toEqual([{ key: "design", name: "Design" }]);
      expect(notebook.entries.entry).not.toHaveProperty("tipTapGcsPath");
      expect(notebook.entries.entry).not.toHaveProperty("yjsGcsPath");
      expect(JSON.parse(await zip.file("entries/hidden.json")!.async("string")).type).toBe("doc");
      expect(await zip.file("latex/latex/entries.tex")!.async("string")).not.toContain("hidden.tex");
      const index = JSON.parse(await zip.file("assets/index.json")!.async("string"));
      expect(index.one.path).toBe(index.two.path);
      expect(Object.keys(zip.files).filter((name) => name.startsWith("assets/blobs/") && !name.endsWith("/"))).toHaveLength(1);
      expect(await zip.file("latex/latex/entries/entry.tex")!.async("string")).toContain(`../${index.one.path}`);
      expect(await zip.file("publications/version-1/notebook.pdf")!.async("string")).toBe("%PDF-1.7\n");
      expect(await zip.file("latex/README.txt")!.async("string")).toContain("may differ from saved PDFs");
      const imported = await readBackup(outputPath);
      try {
        expect(imported.notebook).not.toHaveProperty("access");
        expect(imported.notebook).not.toHaveProperty("orgId");
        expect(imported.documents.entry).toEqual(snapshot().documents.entry);
        expect(readFileSync(imported.assets.one.stagedPath, "utf8")).toBe("same");
        expect(imported.assets.one.stagedPath).toBe(imported.assets.two.stagedPath);
        expect(imported).not.toHaveProperty("publications");
      } finally { rmSync(imported.stagingDir, { recursive: true, force: true }); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 15000);

  it("rejects missing assets without overwriting an existing output file", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
    const outputPath = path.join(dir, "backup.zip");
    writeFileSync(outputPath, "keep");
    try {
      const input = snapshot();
      delete input.assets.one;
      await expect(writeBackup(input, { outputPath, templateDir: "unused", emojiFontPath: "unused", emojiLicensePath: "unused" })).rejects.toThrow("Missing referenced asset");
      expect(readFileSync(outputPath, "utf8")).toBe("keep");
      await expect(writeBackup(snapshot(), { outputPath, templateDir: path.join(root, "services/compile/template"), emojiFontPath: "unused", emojiLicensePath: "unused" })).rejects.toMatchObject({ code: "EEXIST" });
      expect(readFileSync(outputPath, "utf8")).toBe("keep");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("rejects unsafe ZIP paths before staging content", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-unsafe-"));
    try {
      const zip = new JSZip();
      zip.file("../outside.txt", "malicious");
      const file = path.join(dir, "unsafe.zip");
      writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
      await expect(readBackup(file)).rejects.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("streams file-backed assets and PDFs into the archive", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-files-"));
    const assetFile = path.join(dir, "asset");
    const pdfFile = path.join(dir, "saved.pdf");
    const emoji = path.join(dir, "emoji.ttf");
    const license = path.join(dir, "license.txt");
    const outputPath = path.join(dir, "backup.zip");
    for (const [file, content] of [[assetFile, "same"], [pdfFile, "%PDF-1.7\n"], [emoji, "font"], [license, "license"]]) writeFileSync(file, content);
    try {
      const input = snapshot();
      input.assets.one = { contentType: "image/png", filePath: assetFile };
      input.assets.two = { contentType: "image/png", filePath: assetFile };
      input.publications[0] = { id: "version-1", createdAt: "2026-01-01", pdfPath: pdfFile };
      await writeBackup(input, { outputPath, templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license });
      const result = await readBackup(outputPath);
      try { expect(readFileSync(result.assets.one.stagedPath, "utf8")).toBe("same"); }
      finally { rmSync(result.stagingDir, { recursive: true, force: true }); }
      const zip = await JSZip.loadAsync(readFileSync(outputPath));
      expect(await zip.file("publications/version-1/notebook.pdf")!.async("string")).toBe("%PDF-1.7\n");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 15000);

  it("rejects tampered asset bytes before import", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-tamper-"));
    const emoji = path.join(dir, "emoji.ttf");
    const license = path.join(dir, "license.txt");
    const file = path.join(dir, "backup.zip");
    writeFileSync(emoji, "font");
    writeFileSync(license, "license");
    try {
      await writeBackup(snapshot(), { outputPath: file, templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license });
      const zip = await JSZip.loadAsync(readFileSync(file));
      const index = JSON.parse(await zip.file("assets/index.json")!.async("string"));
      zip.file(index.one.path, "evil");
      writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
      await expect(readBackup(file)).rejects.toThrow("checksum mismatch");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 15000);

  it.skipIf(process.env.RUN_BACKUP_PDF_SMOKE !== "1")("rebuilds the generated current-state source without network access", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-pdf-"));
    const image = "engen-compile-smoke";
    const emoji = path.join(dir, "emoji.ttf");
    const license = path.join(dir, "license.txt");
    try {
      writeFileSync(emoji, execFileSync("docker", ["run", "--rm", "--entrypoint", "cat", image, "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"], { maxBuffer: 32 * 1024 * 1024 }));
      writeFileSync(license, "See installed font license");
      const input = snapshot();
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC", "base64");
      input.assets.one.bytes = png;
      input.assets.two.bytes = png;
      const outputPath = path.join(dir, "backup.zip");
      await writeBackup(input, { outputPath, templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license });
      const zip = await JSZip.loadAsync(readFileSync(outputPath));
      const extracted = path.join(dir, "extracted");
      for (const item of Object.values(zip.files)) {
        if (item.dir) continue;
        const target = path.join(extracted, item.name);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, await item.async("nodebuffer"));
      }
      for (let pass = 0; pass < 2; pass++) {
        execFileSync("docker", ["run", "--rm", "--network=none", "--mount", `type=bind,source=${extracted},target=/source`, "--workdir", "/source/latex", "--entrypoint", "lualatex", image, "-interaction=nonstopmode", "-halt-on-error", "-no-shell-escape", "--nosocket", "main.tex"], { stdio: "pipe", maxBuffer: 8 * 1024 * 1024 });
      }
      expect(readFileSync(path.join(extracted, "latex/main.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
      expect(readFileSync(path.join(extracted, "latex/main.log"), "utf8")).not.toContain("Missing character:");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 180000);
});
