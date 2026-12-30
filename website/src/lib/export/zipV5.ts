import JSZip from "jszip";
import {
  BACKUP_FORMAT,
  NOTEBOOK_SCHEMA_VERSION,
  buildExportV5,
  normalizeImportNotebook,
  parseBackupManifest,
  parseCompileSettings,
  type EntryMetadata,
  type NotebookSummary,
} from "@engineering-notebook/shared";

export async function isNewBackupArchive(file: ArrayBuffer): Promise<boolean> {
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) return false;
  try {
    const raw = JSON.parse(await manifestFile.async("string")) as { format?: unknown };
    return raw.format === BACKUP_FORMAT;
  } catch {
    return false;
  }
}

export type ZipAssetBlob = {
  bytes: Uint8Array;
  contentType?: string;
};

/** Select the editable notebook settings from a backup, never its access rules. */
export function notebookImportPatch(summary: NotebookSummary, fallbackName: string, assetIdMap: Map<string, string>) {
  return {
    name: summary.name || fallbackName,
    title: summary.title,
    subtitle: summary.subtitle,
    logoAssetId: summary.logoAssetId ? assetIdMap.get(summary.logoAssetId) ?? summary.logoAssetId : undefined,
    folders: summary.folders,
    phases: summary.phases,
  };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function validateNewBackup(zip: JSZip): Promise<void> {
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) return;
  const raw = JSON.parse(await manifestFile.async("string")) as { format?: unknown };
  if (raw.format !== BACKUP_FORMAT) return;
  parseBackupManifest(raw);
  const indexFile = zip.file("assets/index.json");
  if (!indexFile) throw new Error("Backup is missing assets/index.json");
  const index = JSON.parse(await indexFile.async("string")) as Record<string, { path?: string; sha256?: string; byteSize?: number }>;
  for (const [assetId, item] of Object.entries(index)) {
    if (!item.path?.startsWith("assets/blobs/") || typeof item.sha256 !== "string") throw new Error(`Invalid backup asset ${assetId}`);
    const file = zip.file(item.path);
    if (!file) throw new Error(`Backup is missing asset ${assetId}`);
    const bytes = await file.async("uint8array");
    if (item.byteSize !== undefined && item.byteSize !== bytes.byteLength) throw new Error(`Backup asset size mismatch for ${assetId}`);
    if (await sha256Hex(bytes) !== item.sha256) throw new Error(`Backup asset checksum mismatch for ${assetId}`);
  }
}

export async function exportNotebookZipV5(args: {
  summary: NotebookSummary;
  entries: Record<string, EntryMetadata>;
  tipTapByEntryId: Record<string, unknown>;
  assets?: Record<string, ZipAssetBlob | Uint8Array>;
  members?: Parameters<typeof buildExportV5>[2];
}): Promise<Blob> {
  const zip = new JSZip();
  const exportMeta = buildExportV5(args.summary, args.entries, args.members);
  delete exportMeta.access;
  zip.file("notebook.json", JSON.stringify(exportMeta, null, 2));
  zip.file(
    "manifest.json",
    JSON.stringify(
      {
        schemaVersion: NOTEBOOK_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        entryCount: Object.keys(args.entries).length,
        assetCount: args.assets ? Object.keys(args.assets).length : 0,
      },
      null,
      2
    )
  );
  const entriesFolder = zip.folder("entries");
  for (const [id, doc] of Object.entries(args.tipTapByEntryId)) {
    entriesFolder?.file(`${id}.json`, JSON.stringify(doc, null, 2));
  }
  if (args.assets && Object.keys(args.assets).length) {
    const assetsFolder = zip.folder("assets");
    const index: Record<string, { contentType?: string; byteSize: number }> = {};
    for (const [assetId, raw] of Object.entries(args.assets)) {
      const blob: ZipAssetBlob = raw instanceof Uint8Array ? { bytes: raw } : raw;
      assetsFolder?.folder(assetId)?.file("compressed", blob.bytes);
      index[assetId] = {
        contentType: blob.contentType,
        byteSize: blob.bytes.byteLength,
      };
    }
    assetsFolder?.file("index.json", JSON.stringify(index, null, 2));
  }
  return zip.generateAsync({ type: "blob" });
}

export async function importNotebookZip(
  file: ArrayBuffer,
  orgId: string,
  fallbackName: string
): Promise<{
  summary: NotebookSummary;
  entries: Record<string, EntryMetadata>;
  tipTapByEntryId: Record<string, unknown>;
  members: Record<
    string,
    { name: string; role: string; order: number; imageAssetId?: string }
  >;
  assets: Record<string, ZipAssetBlob>;
}> {
  const zip = await JSZip.loadAsync(file);
  await validateNewBackup(zip);
  const indexFile =
    zip.file("notebook.json") || zip.file("notebook.v5.json") || zip.file("data/notebook.json");
  if (!indexFile) throw new Error("ZIP missing notebook.v5.json / notebook.json");
  const raw = JSON.parse(await indexFile.async("string")) as Record<string, unknown>;
  const imported = normalizeImportNotebook(raw, orgId, fallbackName);
  const summary = {
    ...imported.summary,
    compileSettings: imported.summary.compileSettings ? parseCompileSettings(imported.summary.compileSettings) : imported.summary.compileSettings,
  };
  const { entries, members } = imported;

  const tipTapByEntryId: Record<string, unknown> = {};
  const entryFiles = Object.keys(zip.files).filter(
    (p) =>
      (p.startsWith("entries/") || p.startsWith("data/entry/")) &&
      p.endsWith(".json") &&
      !p.endsWith("/")
  );
  for (const path of entryFiles) {
    const id = path.split("/").pop()!.replace(/\.json$/, "");
    const parsed = JSON.parse(await zip.file(path)!.async("string")) as {
      content?: unknown;
      type?: string;
    };
    tipTapByEntryId[id] = parsed.type === "doc" ? parsed : parsed.content ?? parsed;
  }

  const assets: Record<string, ZipAssetBlob> = {};
  let assetIndex: Record<string, { contentType?: string; path?: string }> = {};
  const indexPath = zip.file("assets/index.json");
  if (indexPath) {
    try {
      assetIndex = JSON.parse(await indexPath.async("string")) as typeof assetIndex;
    } catch {
      assetIndex = {};
    }
  }

  for (const [assetId, item] of Object.entries(assetIndex)) {
    if (!item.path?.startsWith("assets/blobs/")) continue;
    const file = zip.file(item.path);
    if (!file) continue;
    const bytes = await file.async("uint8array");
    assets[assetId] = { bytes, contentType: item.contentType || guessContentType(item.path, bytes) };
  }

  const assetFiles = Object.keys(zip.files).filter(
    (p) =>
      (p.startsWith("assets/") || p.startsWith("data/assets/")) &&
      !p.startsWith("assets/blobs/") &&
      !p.endsWith("/") &&
      !p.endsWith("index.json")
  );
  for (const path of assetFiles) {
    // assets/{assetId}/compressed  OR  assets/{assetId}/original  OR legacy flat
    const parts = path.split("/").filter(Boolean);
    const assetsIdx = parts[0] === "data" ? 1 : 0;
    if (parts[assetsIdx] !== "assets") continue;
    const assetId = parts[assetsIdx + 1];
    if (!assetId) continue;
    const variant = parts[assetsIdx + 2] || "compressed";
    // Prefer compressed; skip if we already have compressed and this is original
    if (assets[assetId] && variant !== "compressed") continue;
    const bytes = await zip.file(path)!.async("uint8array");
    assets[assetId] = {
      bytes,
      contentType: assetIndex[assetId]?.contentType || guessContentType(path, bytes),
    };
  }

  return { summary, entries, tipTapByEntryId, members, assets };
}

function guessContentType(path: string, bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return "image/gif";
  }
  if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}
