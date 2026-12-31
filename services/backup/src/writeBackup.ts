import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import JSZip from "jszip";
import { BACKUP_ARCHIVE_VERSION, BACKUP_FORMAT, buildExportV5, parseBackupNotebook, parseCompileSettings, selectBackupEntries, type BackupAsset, type BackupExportOptions, type BackupPublication, type BackupScope, type EntryMetadata, type NotebookMember, type NotebookSummary } from "@engineering-notebook/shared";
import { buildWorkspace } from "../../compile/src/buildWorkspace.js";
import type { CompileSnapshot } from "../../compile/src/coreClient.js";
import { imageAssetId } from "./remap.js";

type Asset = { contentType: string; bytes?: Buffer; filePath?: string; load?: () => Promise<Buffer> };
type Publication = { id: string; label?: string; createdAt: string; pdf?: Buffer; pdfPath?: string };

export type BackupSnapshot = {
  scope?: BackupScope;
  summary: NotebookSummary;
  entries: Record<string, EntryMetadata>;
  documents: Record<string, unknown>;
  members: Record<string, Omit<NotebookMember, "id">>;
  assets: Record<string, Asset>;
  publications: Publication[];
};

const validId = /^[a-zA-Z0-9_-]{1,128}$/;
const maxInputBytes = 1024 * 1024 * 1024;
type DataSource = Buffer | string;
type DataInfo = { source: DataSource; size: number; sha256: string; prefix: Buffer };

async function inspect(source: DataSource): Promise<DataInfo> {
  const hasher = createHash("sha256");
  let size = 0;
  let prefix = Buffer.alloc(0);
  const input = typeof source === "string" ? fs.createReadStream(source) : [source];
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 64 * 1024 * 1024) throw new Error("Backup item exceeds size limit");
    hasher.update(bytes);
    if (prefix.length < 1024) prefix = Buffer.concat([prefix, bytes.subarray(0, 1024 - prefix.length)]);
  }
  return { source, size, sha256: hasher.digest("hex"), prefix };
}

function zipData(info: DataInfo): Buffer | NodeJS.ReadableStream {
  if (Buffer.isBuffer(info.source)) return info.source;
  const hasher = createHash("sha256");
  let size = 0;
  const source = fs.createReadStream(info.source);
  const verified = new Transform({
    transform(chunk: Buffer, _encoding, callback) { size += chunk.length; hasher.update(chunk); callback(null, chunk); },
    flush(callback) {
      callback(size === info.size && hasher.digest("hex") === info.sha256 ? null : new Error("Backup input changed while reading"));
    },
  });
  source.on("error", (error) => verified.destroy(error));
  return source.pipe(verified);
}

function chooseSource(bytes: Buffer | undefined, filePath: string | undefined): DataSource {
  if (Boolean(bytes) === Boolean(filePath)) throw new Error("Backup item must have exactly one data source");
  return bytes || filePath!;
}

function extension(contentType: string): string {
  const known: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif",
    "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf",
  };
  return known[contentType.toLowerCase().split(";")[0].trim()] || "bin";
}

/** Narrow a snapshot to the requested scope. */
export function scopeSnapshot(snapshot: BackupSnapshot, options: BackupExportOptions): BackupSnapshot {
  const { summary } = snapshot;
  if (options.scope === "full") return { ...snapshot, scope: "full", publications: options.includePublications ? snapshot.publications : [] };
  const base = { schemaVersion: summary.schemaVersion, orgId: summary.orgId, name: summary.name, updatedAt: summary.updatedAt };
  const shared = { scope: options.scope, members: {}, assets: snapshot.assets, publications: [] };
  if (options.scope === "settings") {
    return { ...shared, entries: {}, documents: {}, summary: { ...base, folders: summary.folders, phases: summary.phases, compileSettings: parseCompileSettings(summary.compileSettings) } };
  }
  const selected = selectBackupEntries(summary.folders, snapshot.entries, options);
  if (!selected.entryIds.size && !selected.folderIds.size) throw new Error("The selected entries no longer exist");
  const pick = <T>(items: Record<string, T> | undefined, keep: Set<string>) => Object.fromEntries(Object.entries(items || {}).filter(([id]) => keep.has(id)));
  const entries = pick(snapshot.entries, selected.entryIds);
  const phases = new Set(Object.values(entries).flatMap((entry) => entry.phase ? [entry.phase] : []));
  return {
    ...shared, entries, documents: pick(snapshot.documents, selected.entryIds),
    summary: { ...base, folders: pick(summary.folders, selected.folderIds), phases: pick(summary.phases, phases) },
  };
}

/** Write a backup to a job-local file. The caller owns its upload and lifecycle. */
export async function writeBackup(snapshot: BackupSnapshot, opts: {
  outputPath: string;
  /** Omit to leave generated source out of the archive. */
  source?: { templateDir: string; emojiFontPath: string; emojiLicensePath: string };
  exportedAt?: string;
}): Promise<void> {
  const { summary, documents, members, assets, publications } = snapshot;
  // Stored records can omit fields that the importer requires.
  const entries: Record<string, EntryMetadata> = Object.fromEntries(Object.entries(snapshot.entries).filter(([, entry]) => !entry.deletedAt).map(([id, entry]) => [id, {
    title: entry.title ?? "", authors: entry.authors ?? [], phase: entry.phase ?? null, createdAt: entry.createdAt ?? "",
    updatedAt: entry.updatedAt ?? "", date: entry.date ?? "", folderId: entry.folderId ?? null, order: entry.order ?? 0,
    explorerOrder: entry.explorerOrder ?? undefined, isTemplate: entry.isTemplate ?? undefined, hidden: entry.hidden ?? undefined,
    resources: entry.resources ?? undefined, isValid: entry.isValid ?? undefined, references: entry.references ?? undefined,
    assetIds: entry.assetIds ?? undefined, validationErrors: entry.validationErrors ?? undefined, tags: entry.tags ?? undefined,
  }]));
  const entryIds = Object.keys(entries).sort();
  if (entryIds.length > 10_000 || Object.keys(assets).length > 50_000 || publications.length > 1_000) throw new Error("Backup exceeds item limits");
  for (const id of [...entryIds, ...Object.keys(assets), ...publications.map((publication) => publication.id)]) {
    if (!validId.test(id)) throw new Error("Invalid backup item ID");
  }
  if (new Set(publications.map((p) => p.id)).size !== publications.length) throw new Error("Duplicate publication ID");
  let size = 0;
  const documentJson: Record<string, string> = {};
  for (const id of entryIds) {
    if (!documents[id] || typeof documents[id] !== "object" || (documents[id] as { type?: unknown }).type !== "doc") throw new Error(`Missing or invalid content for entry ${id}`);
    const json = JSON.stringify(documents[id]);
    if (!json || Buffer.byteLength(json) > 64 * 1024 * 1024) throw new Error(`Invalid or oversized content for entry ${id}`);
    documentJson[id] = json;
    size += Buffer.byteLength(json);
  }
  if (size > maxInputBytes) throw new Error("Backup exceeds size limit");

  const required = new Set<string>();
  for (const id of entryIds) for (const assetId of entries[id].assetIds || []) required.add(assetId);
  if (summary.logoAssetId) required.add(summary.logoAssetId);
  for (const member of Object.values(members)) if (!member.deletedAt && member.imageAssetId) required.add(member.imageAssetId);
  for (const id of entryIds) {
    const pending: Array<{ node: unknown; depth: number }> = [{ node: documents[id], depth: 0 }];
    let count = 0;
    while (pending.length) {
      const { node, depth } = pending.pop()!;
      if (!node || typeof node !== "object" || Array.isArray(node) || depth > 100 || ++count > 100_000) throw new Error(`Invalid content for entry ${id}`);
      const value = node as { type?: string; attrs?: { filePath?: string; id?: string }; content?: unknown[] };
      if (typeof value.type !== "string" || (value.content !== undefined && !Array.isArray(value.content))) throw new Error(`Invalid content for entry ${id}`);
      if (value.type === "image") {
        const assetId = imageAssetId(value.attrs);
        if (String(value.attrs?.filePath || "").startsWith("cloud:") || (assetId && Object.hasOwn(assets, assetId))) required.add(assetId);
        else throw new Error("Image has no portable asset reference");
      }
      for (const child of value.content || []) pending.push({ node: child, depth: depth + 1 });
    }
  }
  for (const id of required) if (!Object.hasOwn(assets, id)) throw new Error(`Missing referenced asset ${id}`);

  const zip = new JSZip();
  const assetIndex: Record<string, BackupAsset> = Object.create(null);
  const assetPaths: Record<string, string> = Object.create(null);
  const blobs = new Map<string, string>();
  const blobFiles = new Map<string, DataInfo>();
  for (const id of [...required].sort()) {
    const asset = assets[id];
    const info = await inspect(asset.load ? await asset.load() : chooseSource(asset.bytes, asset.filePath));
    size += info.size;
    if (size > maxInputBytes) throw new Error("Backup exceeds size limit");
    let blobPath = blobs.get(info.sha256);
    if (!blobPath) {
      blobPath = `assets/blobs/${info.sha256}.${extension(asset.contentType)}`;
      blobs.set(info.sha256, blobPath);
      blobFiles.set(blobPath, info);
    }
    assetIndex[id] = { path: blobPath, sha256: info.sha256, byteSize: info.size, contentType: asset.contentType };
    assetPaths[id] = `../${blobPath}`;
  }
  const portableMembers = Object.fromEntries(Object.entries(members).filter(([, member]) => !member.deletedAt).map(([id, member]) => [id, {
    name: member.name, role: member.role, order: member.order, imageAssetId: member.imageAssetId,
  }]));
  for (const id of entryIds) zip.file(`entries/${id}.json`, documentJson[id]);

  const publicationIndex: BackupPublication[] = [];
  const publicationFiles = new Map<string, DataInfo>();
  for (const publication of publications) {
    const info = await inspect(chooseSource(publication.pdf, publication.pdfPath));
    size += info.size;
    if (size > maxInputBytes) throw new Error("Backup exceeds size limit");
    if (info.prefix.indexOf("%PDF-") < 0) throw new Error(`Invalid PDF for publication ${publication.id}`);
    const pdfPath = `publications/${publication.id}/notebook.pdf`;
    publicationFiles.set(pdfPath, info);
    publicationIndex.push({ id: publication.id, label: publication.label, createdAt: publication.createdAt, pdf: { path: pdfPath, sha256: info.sha256, byteSize: info.size } });
  }
  const { access: _access, ...exportMeta } = buildExportV5({
    ...summary,
    folders: Object.fromEntries(Object.entries(summary.folders || {}).map(([id, folder]) => [id, { name: folder.name ?? "", parentId: folder.parentId ?? null, order: folder.order ?? 0 }])),
    phases: Object.fromEntries(Object.entries(summary.phases || {}).map(([id, phase]) => [id, {
      name: phase.name ?? "", description: phase.description ?? "", iconName: phase.iconName ?? "HelpCircle", color: phase.color ?? "#747775", order: phase.order ?? 0, deletedAt: phase.deletedAt ?? undefined,
    }])),
  }, entries, portableMembers);
  const notebook = {
    format: BACKUP_FORMAT, archiveVersion: BACKUP_ARCHIVE_VERSION, exportedAt: opts.exportedAt || new Date().toISOString(),
    scope: snapshot.scope || "full", ...exportMeta, assets: assetIndex, publications: publicationIndex,
  };
  parseBackupNotebook(JSON.parse(JSON.stringify(notebook)));
  zip.file("notebook.json", JSON.stringify(notebook, null, 2));

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-backup-"));
  let outputCreated = false;
  let fd: number | undefined;
  try {
    fd = fs.openSync(opts.outputPath, "wx");
    outputCreated = true;
    for (const [name, info] of [...blobFiles, ...publicationFiles]) zip.file(name, zipData(info));
    if (opts.source) addSource(opts.source, workDir, zip, { summary, entries, documents, members: portableMembers, assets }, entryIds, [...required], assetPaths);
    await pipeline(zip.generateNodeStream({ streamFiles: true, compression: "DEFLATE" }), fs.createWriteStream(opts.outputPath, { fd }));
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* stream already closed */ } }
    if (outputCreated) fs.rmSync(opts.outputPath, { force: true });
    throw error;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function addSource(opts: NonNullable<Parameters<typeof writeBackup>[1]["source"]>, workDir: string, zip: JSZip, snapshot: Omit<BackupSnapshot, "publications">, entryIds: string[], required: string[], assetPaths: Record<string, string>) {
  const { summary, entries, documents, members: portableMembers, assets } = snapshot;
  const compileSnapshot: CompileSnapshot = {
    orgId: summary.orgId, notebookId: "backup", notebook: { id: "backup", ...summary },
    members: Object.entries(portableMembers).map(([id, member]) => ({ id, name: member.name, role: member.role, order: member.order, imageAssetId: member.imageAssetId })),
    entries: Object.fromEntries(entryIds.map((id) => [id, { ...entries[id], tipTap: documents[id] }])),
    assets: Object.fromEntries([...required].map((id) => [id, { contentType: assets[id].contentType, bytes: Buffer.alloc(0) }])),
  };
  buildWorkspace({ workDir, templateDir: opts.templateDir, snapshot: compileSnapshot, assetPaths, copyAssets: false });
  function addDirectory(relative: string) {
    const absolute = path.join(workDir, relative);
    for (const item of fs.readdirSync(absolute, { withFileTypes: true })) {
      const name = path.posix.join(relative, item.name);
      if (item.isDirectory()) addDirectory(name);
      else if (item.isFile()) zip.file(`latex/${name}`, fs.createReadStream(path.join(workDir, name)));
    }
  }
  for (const name of ["main.tex", "notebook.sty"]) zip.file(`latex/${name}`, fs.createReadStream(path.join(workDir, name)));
  for (const directory of ["latex", "fonts"]) addDirectory(directory);
  zip.file("latex/fonts/emoji/NotoColorEmoji.ttf", fs.createReadStream(opts.emojiFontPath));
  zip.file("latex/fonts/emoji/LICENSE.txt", fs.createReadStream(opts.emojiLicensePath));
  zip.file("latex/README.txt", "Current notebook source at backup time; it may differ from saved PDFs.\n\nKeep the entire backup extracted so ../assets paths resolve. Install the included Noto Color Emoji font and TeX Live dependencies, then run twice from this directory:\n\nlualatex -interaction=nonstopmode -halt-on-error -no-shell-escape --nosocket main.tex\n");
}
