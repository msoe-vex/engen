import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { parseBackupExportOptions, parseBackupNotebook, type EntryMetadata, type NotebookSummary } from "../../../packages/shared/src/index.js";
import { scopeSnapshot, writeBackup, type BackupSnapshot } from "../../backup/src/writeBackup.js";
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
    publications: [{ id: "version-1", label: "Saved", createdAt: "2026-01-01", pdf: Buffer.from("%PDF-1.7\n%%EOF\n") }],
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
      await writeBackup(snapshot(), { outputPath, source: { templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license } });
      const zip = await JSZip.loadAsync(readFileSync(outputPath));
      const notebook = parseBackupNotebook(JSON.parse(await zip.file("notebook.json")!.async("string")));
      expect(notebook.publications.map((item) => item.id)).toEqual(["version-1"]);
      expect(notebook.scope).toBe("full");
      for (const old of ["manifest.json", "assets/index.json", "publications/version-1/publication.json"]) expect(zip.file(old)).toBeNull();
      expect(notebook).not.toHaveProperty("access");
      expect(notebook.entries.entry.tags).toEqual([{ key: "design", name: "Design" }]);
      expect(notebook.entries.entry).not.toHaveProperty("tipTapGcsPath");
      expect(notebook.entries.entry).not.toHaveProperty("yjsGcsPath");
      expect(JSON.parse(await zip.file("entries/hidden.json")!.async("string")).type).toBe("doc");
      expect(await zip.file("latex/latex/entries.tex")!.async("string")).not.toContain("hidden.tex");
      const index = notebook.assets;
      expect(index.one.path).toBe(index.two.path);
      expect(Object.keys(zip.files).filter((name) => name.startsWith("assets/blobs/") && !name.endsWith("/"))).toHaveLength(1);
      expect(await zip.file("latex/latex/entries/entry.tex")!.async("string")).toContain(`../${index.one.path}`);
      expect(await zip.file("publications/version-1/notebook.pdf")!.async("string")).toBe("%PDF-1.7\n%%EOF\n");
      expect(await zip.file("latex/README.txt")!.async("string")).toContain("may differ from saved PDFs");
      const imported = await readBackup(outputPath);
      try {
        expect(imported.notebook).not.toHaveProperty("access");
        expect(imported.notebook).not.toHaveProperty("orgId");
        expect(imported.documents.entry).toEqual(snapshot().documents.entry);
        expect(readFileSync(imported.assets.one.stagedPath, "utf8")).toBe("same");
        expect(imported.assets.one.stagedPath).toBe(imported.assets.two.stagedPath);
        expect(imported.publications[0]).toMatchObject({ id: "version-1", label: "Saved" });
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
      await expect(writeBackup(input, { outputPath })).rejects.toThrow("Missing referenced asset");
      expect(readFileSync(outputPath, "utf8")).toBe("keep");
      await expect(writeBackup(snapshot(), { outputPath })).rejects.toMatchObject({ code: "EEXIST" });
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
    for (const [file, content] of [[assetFile, "same"], [pdfFile, "%PDF-1.7\n%%EOF\n"], [emoji, "font"], [license, "license"]]) writeFileSync(file, content);
    try {
      const input = snapshot();
      input.assets.one = { contentType: "image/png", filePath: assetFile };
      input.assets.two = { contentType: "image/png", filePath: assetFile };
      input.publications[0] = { id: "version-1", createdAt: "2026-01-01", pdfPath: pdfFile };
      await writeBackup(input, { outputPath, source: { templateDir: path.join(root, "services/compile/template"), emojiFontPath: emoji, emojiLicensePath: license } });
      const result = await readBackup(outputPath);
      try { expect(readFileSync(result.assets.one.stagedPath, "utf8")).toBe("same"); }
      finally { rmSync(result.stagingDir, { recursive: true, force: true }); }
      const zip = await JSZip.loadAsync(readFileSync(outputPath));
      expect(await zip.file("publications/version-1/notebook.pdf")!.async("string")).toBe("%PDF-1.7\n%%EOF\n");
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
      await writeBackup(snapshot(), { outputPath: file });
      const zip = await JSZip.loadAsync(readFileSync(file));
      const index = JSON.parse(await zip.file("notebook.json")!.async("string")).assets;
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
      await writeBackup(input, { outputPath });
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

  async function withDir(run: (file: string) => Promise<void>) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
    try { await run(path.join(dir, "backup.zip")); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  async function zipOf(file: string, files: Record<string, unknown>) {
    const zip = new JSZip();
    for (const [name, value] of Object.entries(files)) zip.file(name, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value));
    writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
    return file;
  }
  async function read(file: string) {
    const result = await readBackup(file);
    rmSync(result.stagingDir, { recursive: true, force: true });
    return result;
  }
  const phase = { name: "Build", description: "", iconName: "Wrench", color: "#000000", order: 0 };

  it("exports only the selection with its folders, phases, and images", () => withDir(async (file) => {
    const input = snapshot();
    input.summary = { ...summary, title: "Title", logoAssetId: "logo", folders: {
      top: { name: "Top", parentId: null, order: 0 }, mid: { name: "Mid", parentId: "top", order: 0 },
      leaf: { name: "Leaf", parentId: "mid", order: 0 }, other: { name: "Other", parentId: null, order: 1 },
    }, phases: { build: phase, unused: phase } };
    input.entries = { entry: { ...entry, folderId: "leaf", phase: "build", assetIds: [] }, hidden: { ...entry, folderId: "other" } };
    input.members = { m: { name: "Ada", role: "Lead", order: 0 } };
    input.assets.logo = { contentType: "image/png", bytes: Buffer.from("logo") };
    await writeBackup(scopeSnapshot(input, parseBackupExportOptions({ scope: "entries", folderIds: ["mid"] })), { outputPath: file });
    const zip = await JSZip.loadAsync(readFileSync(file));
    expect(Object.keys(zip.files).some((name) => name.startsWith("latex/"))).toBe(false);
    const result = await read(file);
    expect(result.scope).toBe("entries");
    expect(Object.keys(result.documents)).toEqual(["entry"]);
    expect(Object.keys(result.notebook.folders as object).sort()).toEqual(["leaf", "mid", "top"]);
    expect(Object.keys(result.notebook.phases as object)).toEqual(["build"]);
    expect(Object.keys(result.assets)).toEqual(["one"]);
    expect(result.notebook.title).toBeUndefined();
    expect(result.notebook.members).toEqual({});
    expect(result.publications).toEqual([]);
  }));

  it("exports settings without content", () => withDir(async (file) => {
    const input = { ...snapshot(), summary: { ...summary, phases: { build: phase } } };
    await writeBackup(scopeSnapshot(input, parseBackupExportOptions({ scope: "settings" })), { outputPath: file });
    const result = await read(file);
    expect(result).toMatchObject({ scope: "settings", documents: {}, assets: {}, publications: [] });
    expect(result.notebook).toMatchObject({ phases: { build: phase }, compileSettings: { pageSize: "a4" } });
  }));

  it("still reads version 1 archives", () => withDir(async (file) => {
    const pdf = Buffer.from("%PDF-1.7\n%%EOF\n");
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    const result = await read(await zipOf(file, {
      "manifest.json": { format: "engen-notebook-backup", archiveVersion: 1, notebookSchemaVersion: 5, exportedAt: "2026-01-01T00:00:00Z", notebook: "notebook.json", entriesDirectory: "entries/", assetsIndex: "assets/index.json", latexDirectory: "latex/", publications: ["publications/v1/publication.json"] },
      "notebook.json": { schemaVersion: 5, name: "Old", folders: {}, entries: { entry: { ...entry, assetIds: [] } } },
      "entries/entry.json": { type: "doc", content: [] },
      "assets/index.json": {},
      "publications/v1/publication.json": { id: "v1", createdAt: "2026-01-01", pdf: { path: "publications/v1/notebook.pdf", sha256, byteSize: pdf.length } },
      "publications/v1/notebook.pdf": pdf,
    }));
    expect(result).toMatchObject({ scope: "full", legacy: false, notebook: { name: "Old" } });
    expect(result.publications[0].id).toBe("v1");
  }));

  it("reads legacy v4 and v5 archives", () => withDir(async (file) => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    const v4 = await read(await zipOf(file, {
      "data/notebook.json": { version: 4, team: { teamName: "Robots", teamNumber: "1", organization: "School", logo: "data/assets/compressed/abc.png", members: { m: { name: "Ada", role: "Lead", order: 0 } } },
        phases: { build: { name: "Build" } }, entries: { e1: { title: "First", authors: ["Ada"], phase: "build", date: "2025-01-01", assets: ["data/assets/compressed/abc.png"] } } },
      "data/entries/e1.json": { content: { type: "doc", content: [{ type: "image", attrs: { id: "block", src: "data/assets/compressed/abc.png", filePath: "data/assets/compressed/abc.png" } }] } },
      "data/assets/compressed/abc.png": png, "data/assets/original/zzz.png": png, "main.tex": "ignored",
    }));
    expect(v4).toMatchObject({ legacy: true, notebook: { name: "", title: "Robots", logoAssetId: "abc", members: { m: { name: "Ada" } }, entries: { e1: { assetIds: ["abc"], phase: "build" } } } });
    expect(Object.keys(v4.assets)).toEqual(["abc"]);
    expect(v4.assets.abc.contentType).toBe("image/png");
    expect(v4.documents.e1).toMatchObject({ content: [{ attrs: { id: "block", filePath: "cloud:abc" } }] });

    const v5 = await read(await zipOf(file, {
      "manifest.json": { schemaVersion: 5, exportedAt: "2026-01-01", entryCount: 1, assetCount: 1 },
      "notebook.v5.json": { schemaVersion: 5, name: "Five", folders: {}, access: { mode: "org" }, entries: { e1: { ...entry, assetIds: ["img", "gone"] } } },
      "entries/e1.json": { type: "doc", content: [{ type: "image", attrs: { filePath: "cloud:img" } }] },
      "assets/index.json": { img: { contentType: "image/png" } }, "assets/img/compressed": png,
    }));
    expect(v5.notebook).toMatchObject({ name: "Five", entries: { e1: { assetIds: ["img"], tags: entry.tags } } });
    expect(v5.notebook).not.toHaveProperty("access");
  }));

  it("rejects corrupt, unsupported, and newer archives", () => withDir(async (file) => {
    const v5 = { schemaVersion: 5, name: "N", folders: {}, entries: {} };
    const v2 = { ...v5, format: "engen-notebook-backup", archiveVersion: 2, exportedAt: "2026-01-01", scope: "full", assets: {}, publications: [] };
    const reject = async (files: Record<string, unknown>, message: string) => expect(readBackup(await zipOf(file, files))).rejects.toThrow(message);
    await reject({ "manifest.json": "{broken", "notebook.json": v5 }, "Invalid backup JSON");
    await reject({ "manifest.json": { format: "other" }, "notebook.json": v5 }, "Unsupported");
    await reject({ "notebook.json": { ...v2, archiveVersion: 3 } }, "newer version");
    await reject({ "readme.txt": "hi" }, "not a notebook backup");
    await reject({ "notebook.json": { hello: 1 } }, "Unsupported");
    await reject({ "notebook.json": v5, "assets/blobs/x.png": "x" }, "manifest is missing");
    const fake = Buffer.from("%PDF-1.7 no trailer");
    await reject({ "notebook.json": { ...v2, publications: [{ id: "p", createdAt: "2026-01-01", pdf: { path: "publications/p/notebook.pdf", sha256: createHash("sha256").update(fake).digest("hex"), byteSize: fake.length } }] }, "publications/p/notebook.pdf": fake }, "Invalid PDF");
    writeFileSync(file, "not a zip");
    await expect(readBackup(file)).rejects.toThrow("not a valid ZIP");
  }));
});
