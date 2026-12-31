import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as yauzl from "yauzl";
import { NOTEBOOK_SCHEMA_VERSION, isValidPdf, parseBackupManifest, parseBackupNotebook, parseBackupPublications, parseCompileSettings, type BackupAsset, type BackupPublication, type BackupScope } from "@engineering-notebook/shared";
import { convertLegacy, guessContentType } from "./legacy.js";
import { imageAssetId } from "./remap.js";

const maxArchiveBytes = 1024 * 1024 * 1024;
const maxFileBytes = 64 * 1024 * 1024;
const maxEntries = 50_000;
const itemId = /^[a-zA-Z0-9_-]{1,128}$/;
const digestPattern = /^[a-f0-9]{64}$/;

export type ValidatedBackup = {
  scope: BackupScope;
  legacy: boolean;
  exportedAt: string | null;
  notebook: Record<string, unknown>;
  documents: Record<string, unknown>;
  assets: Record<string, BackupAsset & { stagedPath: string }>;
  publications: Array<BackupPublication & { stagedPath: string }>;
  /** Caller must remove this directory after the import job finishes. */
  stagingDir: string;
};

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringArray(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 10_000 && value.every((item) => typeof item === "string" && item.length <= 10_000);
}

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true },
    (error, zip) => error || !zip ? reject(new Error("This file is not a valid ZIP archive")) : resolve(zip)));
}

function scan(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, yauzl.Entry>();
    let total = 0;
    let count = 0;
    zip.on("error", reject);
    zip.on("entry", (entry: yauzl.Entry) => {
      try {
        const name = entry.fileName;
        const parts = name.replace(/\/$/, "").split("/");
        const unixType = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (!name || name.length > 512 || name.includes("\0") || name.includes("\\") || name.startsWith("/") ||
            parts.some((part) => !part || part === "." || part === "..") || parts.length > 20 ||
            unixType === 0xa000 || (unixType && unixType !== 0x8000 && unixType !== 0x4000) ||
            entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) throw new Error("Unsafe backup entry");
        if (found.has(name)) throw new Error("Duplicate backup entry");
        if (++count > maxEntries || !Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize > maxFileBytes ||
            !Number.isSafeInteger(entry.compressedSize) || entry.compressedSize > maxArchiveBytes) throw new Error("Backup entry exceeds limits");
        total += entry.uncompressedSize;
        if (total > maxArchiveBytes) throw new Error("Backup exceeds expanded size limit");
        found.set(name, entry);
        zip.readEntry();
      } catch (error) { reject(error); }
    });
    zip.once("end", () => resolve(found));
    zip.readEntry();
  });
}

function streamEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) =>
    error || !stream ? reject(error || new Error("Cannot read backup entry")) : resolve(stream)));
}

async function readJson(zip: yauzl.ZipFile, entries: Map<string, yauzl.Entry>, name: string): Promise<unknown> {
  const entry = entries.get(name);
  if (!entry || name.endsWith("/")) throw new Error(`Missing backup file: ${name}`);
  if (entry.uncompressedSize > 16 * 1024 * 1024) throw new Error(`Backup JSON too large: ${name}`);
  const stream = await streamEntry(zip, entry);
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk));
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new Error(`Invalid backup JSON: ${name}`); }
}

async function stage(zip: yauzl.ZipFile, entry: yauzl.Entry, target: string): Promise<string> {
  const hasher = createHash("sha256");
  const stream = await streamEntry(zip, entry);
  const digestStream = new Transform({ transform(chunk: Buffer, _encoding, callback) { hasher.update(chunk); callback(null, chunk); } });
  await pipeline(stream, digestStream, fs.createWriteStream(target, { flags: "wx" }));
  return hasher.digest("hex");
}

/** Validate and stage archive data. Generated source is never extracted or executed. */
export async function readBackup(file: string): Promise<ValidatedBackup> {
  if (fs.statSync(file).size > maxArchiveBytes) throw new Error("Backup exceeds compressed size limit");
  const zip = await openZip(file);
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-import-"));
  try {
    const entries = await scan(zip);
    const json = (name: string) => readJson(zip, entries, name);
    const manifest = entries.has("manifest.json") ? await json("manifest.json") : undefined;
    const legacyManifest = object(manifest) && manifest.format === undefined && manifest.archiveVersion === undefined && manifest.schemaVersion !== undefined;
    let raw: unknown;
    let rawIndex: unknown;
    let publicationIndex: BackupPublication[] = [];
    let scope: BackupScope = "full";
    let exportedAt: string | null = null;
    let legacy: Awaited<ReturnType<typeof convertLegacy>> | undefined;
    if (manifest !== undefined && !legacyManifest) {
      const v1 = parseBackupManifest(manifest);
      raw = await json(v1.notebook);
      if (object(raw) && raw.schemaVersion !== v1.notebookSchemaVersion) throw new Error("Invalid notebook metadata");
      rawIndex = await json(v1.assetsIndex);
      exportedAt = v1.exportedAt;
      publicationIndex = parseBackupPublications(await Promise.all(v1.publications.map(json)));
      if (publicationIndex.some((item, i) => v1.publications[i] !== `publications/${item.id}/publication.json`)) throw new Error("Invalid backup publications");
    } else {
      const indexName = ["notebook.json", "notebook.v5.json", "data/notebook.json"].find((name) => entries.has(name));
      if (!indexName) throw new Error("This ZIP is not a notebook backup");
      raw = await json(indexName);
      if (object(raw) && (raw.format !== undefined || raw.archiveVersion !== undefined)) {
        const v2 = parseBackupNotebook(raw);
        ({ assets: rawIndex, publications: publicationIndex, scope, exportedAt } = v2);
      } else {
        if ([...entries.keys()].some((name) => name.startsWith("assets/blobs/"))) throw new Error("Backup manifest is missing");
        legacy = await convertLegacy(raw, { names: [...entries.keys()], empty: new Set([...entries].filter(([, entry]) => !entry.uncompressedSize).map(([name]) => name)), readJson: json });
        raw = legacy.notebook;
        const index: Record<string, BackupAsset> = {};
        for (const [id, source] of legacy.assets) {
          const temp = path.join(stagingDir, `legacy-${id}`);
          let sha256: string;
          if ("file" in source) sha256 = await stage(zip, entries.get(source.file)!, temp);
          else { fs.writeFileSync(temp, source.bytes); sha256 = createHash("sha256").update(source.bytes).digest("hex"); }
          const head = Buffer.alloc(16);
          const fd = fs.openSync(temp, "r");
          fs.readSync(fd, head, 0, 16, 0);
          fs.closeSync(fd);
          const declared = object(legacy.contentTypes[id]) ? (legacy.contentTypes[id] as Record<string, unknown>).contentType : undefined;
          const contentType = typeof declared === "string" && /^image\/[a-z0-9.+-]{1,100}$/i.test(declared) ? declared : guessContentType("file" in source ? source.file : "", head);
          index[id] = { path: `assets/blobs/${sha256}.bin`, sha256, byteSize: fs.statSync(temp).size, contentType };
          fs.renameSync(temp, path.join(stagingDir, sha256));
        }
        rawIndex = index;
      }
    }
    if (!object(raw) || raw.schemaVersion !== NOTEBOOK_SCHEMA_VERSION || typeof raw.name !== "string" ||
        raw.name.length > 1000 || (raw.title !== undefined && typeof raw.title !== "string") ||
        (raw.subtitle !== undefined && typeof raw.subtitle !== "string") ||
        !object(raw.entries) || !object(raw.folders) || (raw.phases !== undefined && !object(raw.phases))) throw new Error("Invalid notebook metadata");
    const folders: Record<string, Record<string, unknown>> = Object.create(null);
    for (const [id, folder] of Object.entries(raw.folders)) {
      if (!itemId.test(id) || !object(folder) || typeof folder.name !== "string" ||
          (folder.parentId !== null && typeof folder.parentId !== "string") ||
          typeof folder.order !== "number" || !Number.isFinite(folder.order)) throw new Error("Invalid folder metadata");
      folders[id] = { name: folder.name, parentId: folder.parentId, order: folder.order };
    }
    const phases: Record<string, Record<string, unknown>> = Object.create(null);
    for (const [id, phase] of Object.entries((raw.phases || {}) as Record<string, unknown>)) {
      if (!itemId.test(id) || !object(phase) || typeof phase.name !== "string" ||
          typeof phase.description !== "string" || typeof phase.iconName !== "string" ||
          typeof phase.color !== "string" || typeof phase.order !== "number" || !Number.isFinite(phase.order)) throw new Error("Invalid phase metadata");
      phases[id] = { name: phase.name, description: phase.description, iconName: phase.iconName, color: phase.color, order: phase.order, deletedAt: phase.deletedAt };
    }
    const entryMeta: Record<string, Record<string, unknown>> = Object.create(null);
    const documents: Record<string, unknown> = Object.create(null);
    const referencedAssets = new Set<string>();
    for (const [id, meta] of Object.entries(raw.entries)) {
      if (!itemId.test(id) || !object(meta) || typeof meta.title !== "string" || !stringArray(meta.authors) || (meta.assetIds !== undefined &&
          (!Array.isArray(meta.assetIds) || meta.assetIds.some((assetId) => typeof assetId !== "string" || !itemId.test(assetId))))) {
        throw new Error("Invalid entry metadata");
      }
      if (typeof meta.createdAt !== "string" || typeof meta.updatedAt !== "string" || typeof meta.date !== "string" ||
          (meta.phase !== null && typeof meta.phase !== "string") || (meta.folderId !== null && typeof meta.folderId !== "string") ||
          typeof meta.order !== "number" || !Number.isFinite(meta.order) ||
          (meta.explorerOrder !== undefined && (typeof meta.explorerOrder !== "number" || !Number.isFinite(meta.explorerOrder))) ||
          (meta.hidden !== undefined && typeof meta.hidden !== "boolean") ||
          (meta.isTemplate !== undefined && typeof meta.isTemplate !== "boolean") ||
          (meta.isValid !== undefined && typeof meta.isValid !== "boolean") ||
          (meta.references !== undefined && !stringArray(meta.references)) ||
          (meta.validationErrors !== undefined && !stringArray(meta.validationErrors)) ||
          (meta.resources !== undefined && !object(meta.resources))) throw new Error("Invalid entry metadata");
      const clean: Record<string, unknown> = {
        title: meta.title, authors: meta.authors, phase: meta.phase, createdAt: meta.createdAt,
        updatedAt: meta.updatedAt, date: meta.date, folderId: meta.folderId, order: meta.order,
      };
      for (const key of ["explorerOrder", "isTemplate", "hidden", "resources", "isValid", "references", "assetIds", "validationErrors", "tags"]) {
        if (meta[key] !== undefined) clean[key] = meta[key];
      }
      entryMeta[id] = clean;
      for (const assetId of (meta.assetIds || []) as string[]) referencedAssets.add(assetId);
      const doc = legacy ? legacy.documents[id] : await json(`entries/${id}.json`);
      if (!object(doc) || doc.type !== "doc" || (doc.content !== undefined && !Array.isArray(doc.content))) throw new Error(`Invalid entry document: ${id}`);
      const nodes: Array<{ node: unknown; depth: number }> = [{ node: doc, depth: 0 }];
      let nodeCount = 0;
      while (nodes.length) {
        const current = nodes.pop()!;
        if (++nodeCount > 100_000 || current.depth > 100 || !object(current.node) || typeof current.node.type !== "string" ||
            (current.node.content !== undefined && !Array.isArray(current.node.content))) throw new Error(`Invalid entry document: ${id}`);
        if (current.node.type === "image") {
          if (!object(current.node.attrs)) throw new Error(`Invalid image reference: ${id}`);
          const assetId = imageAssetId(current.node.attrs);
          if (!itemId.test(assetId)) throw new Error(`Invalid image reference: ${id}`);
          referencedAssets.add(assetId);
        }
        for (const node of (current.node.content || []) as unknown[]) nodes.push({ node, depth: current.depth + 1 });
      }
      documents[id] = doc;
    }
    if (!object(rawIndex) || Object.keys(rawIndex).length > maxEntries) throw new Error("Invalid asset index");
    const assets: ValidatedBackup["assets"] = Object.create(null);
    const staged = new Map<string, { path: string; archivePath: string; size: number }>();
    for (const [id, item] of Object.entries(rawIndex)) {
      if (!itemId.test(id) || !object(item) || typeof item.sha256 !== "string" || !digestPattern.test(item.sha256) ||
          typeof item.path !== "string" || !item.path.startsWith(`assets/blobs/${item.sha256}.`) ||
          !/^assets\/blobs\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/.test(item.path) ||
          typeof item.contentType !== "string" || item.contentType.length > 255 ||
          !Number.isSafeInteger(item.byteSize) || (item.byteSize as number) < 0 || (item.byteSize as number) > maxFileBytes) {
        throw new Error("Invalid asset index entry");
      }
      const blob = entries.get(item.path);
      if (!legacy && (!blob || blob.uncompressedSize !== item.byteSize)) throw new Error(`Missing or invalid asset: ${id}`);
      let stagedBlob = staged.get(item.sha256);
      if (!stagedBlob) {
        const stagedPath = path.join(stagingDir, item.sha256);
        if (blob && !legacy && await stage(zip, blob, stagedPath) !== item.sha256) throw new Error(`Asset checksum mismatch: ${id}`);
        stagedBlob = { path: stagedPath, archivePath: item.path, size: item.byteSize as number };
        staged.set(item.sha256, stagedBlob);
      } else if (stagedBlob.size !== item.byteSize || stagedBlob.archivePath !== item.path) throw new Error("Conflicting asset metadata");
      assets[id] = { path: item.path, sha256: item.sha256, byteSize: item.byteSize as number, contentType: item.contentType, stagedPath: stagedBlob.path };
    }
    for (const assetId of referencedAssets) if (!itemId.test(assetId) || !assets[assetId]) throw new Error(`Missing referenced asset: ${assetId}`);
    if (raw.logoAssetId !== undefined && (typeof raw.logoAssetId !== "string" || !assets[raw.logoAssetId])) throw new Error("Missing notebook logo");
    const members: Record<string, Record<string, unknown>> = Object.create(null);
    if (raw.members !== undefined) {
      if (!object(raw.members)) throw new Error("Invalid notebook members");
      for (const [id, member] of Object.entries(raw.members)) {
        if (!itemId.test(id) || !object(member) || typeof member.name !== "string" || typeof member.role !== "string" ||
            typeof member.order !== "number" || !Number.isFinite(member.order) ||
            (member.imageAssetId !== undefined && (typeof member.imageAssetId !== "string" || !assets[member.imageAssetId]))) {
          throw new Error("Invalid notebook member");
        }
        members[id] = { name: member.name, role: member.role, order: member.order, imageAssetId: member.imageAssetId };
      }
    }
    const publications: ValidatedBackup["publications"] = [];
    for (const item of publicationIndex) {
      const pdf = entries.get(item.pdf.path);
      if (!pdf || pdf.uncompressedSize !== item.pdf.byteSize) throw new Error(`Missing or invalid PDF: ${item.id}`);
      const stagedPath = path.join(stagingDir, `pdf-${item.id}`);
      if (await stage(zip, pdf, stagedPath) !== item.pdf.sha256) throw new Error(`PDF checksum mismatch: ${item.id}`);
      if (!isValidPdf(fs.readFileSync(stagedPath))) throw new Error(`Invalid PDF: ${item.label || item.id}`);
      publications.push({ ...item, stagedPath });
    }
    const notebook: Record<string, unknown> = {
      schemaVersion: raw.schemaVersion, name: raw.name, title: raw.title, subtitle: raw.subtitle,
      logoAssetId: raw.logoAssetId, folders, phases, entries: entryMeta, members,
      ...(raw.compileSettings !== undefined ? { compileSettings: parseCompileSettings(raw.compileSettings) } : {}),
    };
    return { scope, legacy: Boolean(legacy), exportedAt, notebook, documents, assets, publications, stagingDir };
  } catch (error) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  } finally { zip.close(); }
}
