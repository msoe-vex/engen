import { MAX_COMPILE_EXPORTS, MAX_UPLOAD_BYTES } from "./limits.js";
import { NOTEBOOK_SCHEMA_VERSION, type NotebookExport } from "./types.js";

export const BACKUP_FORMAT = "engen-notebook-backup";
export const BACKUP_ARCHIVE_VERSION = 2;
export const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;
export const BACKUP_SCOPES = ["full", "entries", "settings"] as const;
export const BACKUP_CONFLICT_MODES = ["copy", "replace", "skip"] as const;
const itemId = /^[a-zA-Z0-9_-]{1,128}$/;

export type BackupScope = (typeof BACKUP_SCOPES)[number];
export type BackupConflictMode = (typeof BACKUP_CONFLICT_MODES)[number];
export type BackupAsset = { path: string; sha256: string; byteSize: number; contentType: string };
export type BackupPublication = { id: string; label?: string; createdAt: string; pdf: { path: string; sha256: string; byteSize: number } };

/** `notebook.json` in a version 2 archive. */
export type BackupNotebook = NotebookExport & {
  format: typeof BACKUP_FORMAT;
  archiveVersion: typeof BACKUP_ARCHIVE_VERSION;
  exportedAt: string;
  scope: BackupScope;
  assets: Record<string, BackupAsset>;
  publications: BackupPublication[];
};

export type BackupExportOptions = {
  scope: BackupScope;
  entryIds: string[];
  folderIds: string[];
  includePublications: boolean;
  includeSource: boolean;
};

export type BackupImportOptions = {
  /** `entries` leaves the destination's name, title, layout, and members alone. */
  mode: "all" | "entries";
  conflict: BackupConflictMode;
  publicationIds: string[];
};

export type BackupPreview = {
  name: string;
  scope: BackupScope;
  legacy: boolean;
  exportedAt: string | null;
  entryCount: number;
  folderCount: number;
  phaseCount: number;
  assetCount: number;
  memberCount: number;
  hasLayout: boolean;
  conflictCount: number;
  trashedConflictCount: number;
  /** A few conflicting titles; `conflictCount` has the total. */
  conflictTitles: string[];
  publications: Array<{ id: string; label: string | null; createdAt: string; byteSize: number; duplicate: boolean }>;
  freePublicationSlots: number;
};

export type BackupImportResult = { added: number; copied: number; replaced: number; skipped: number; publications: number };

/** Version 1 archives keep this in a separate `manifest.json`. */
export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  archiveVersion: 1;
  notebookSchemaVersion: typeof NOTEBOOK_SCHEMA_VERSION;
  exportedAt: string;
  notebook: "notebook.json";
  entriesDirectory: "entries/";
  assetsIndex: "assets/index.json";
  latexDirectory: "latex/";
  publications: string[];
};

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function validTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Validate paths before any archive entry is selected or extracted. */
export function parseBackupManifest(value: unknown): BackupManifest {
  if (!record(value)) throw new Error("Invalid backup manifest");
  const manifest = value;
  if (manifest.format !== BACKUP_FORMAT || manifest.archiveVersion !== 1) {
    throw new Error("Unsupported backup archive format or version");
  }
  if (manifest.notebookSchemaVersion !== NOTEBOOK_SCHEMA_VERSION) throw new Error("Unsupported notebook schema version");
  if (!validTime(manifest.exportedAt)) throw new Error("Invalid backup timestamp");
  if (manifest.notebook !== "notebook.json" || manifest.entriesDirectory !== "entries/" ||
      manifest.assetsIndex !== "assets/index.json" || manifest.latexDirectory !== "latex/") {
    throw new Error("Invalid backup paths");
  }
  if (!Array.isArray(manifest.publications) || manifest.publications.length > 1000 ||
      manifest.publications.some((item) => typeof item !== "string" || !/^publications\/[a-zA-Z0-9_-]{1,128}\/publication\.json$/.test(item)) ||
      new Set(manifest.publications).size !== manifest.publications.length) {
    throw new Error("Invalid backup publications");
  }
  return manifest as BackupManifest;
}

export function parseBackupPublications(value: unknown): BackupPublication[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error("Invalid backup publications");
  const seen = new Set<string>();
  return value.map((item) => {
    if (!record(item) || typeof item.id !== "string" || !itemId.test(item.id) || seen.has(item.id) || !validTime(item.createdAt) ||
        (item.label !== undefined && (typeof item.label !== "string" || item.label.length > 500)) || !record(item.pdf)) {
      throw new Error("Invalid backup publications");
    }
    const { path, sha256, byteSize } = item.pdf;
    if (path !== `publications/${item.id}/notebook.pdf` || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
        !Number.isSafeInteger(byteSize) || (byteSize as number) <= 0 || (byteSize as number) > MAX_UPLOAD_BYTES) {
      throw new Error("Invalid backup publications");
    }
    seen.add(item.id);
    return {
      id: item.id, ...(typeof item.label === "string" ? { label: item.label } : {}), createdAt: item.createdAt,
      pdf: { path: path as string, sha256, byteSize: byteSize as number },
    };
  });
}

/** Validate the archive header inside a version 2 `notebook.json`. */
export function parseBackupNotebook(value: unknown): BackupNotebook {
  if (!record(value) || value.format !== BACKUP_FORMAT) throw new Error("Unsupported backup archive format or version");
  if (typeof value.archiveVersion === "number" && value.archiveVersion > BACKUP_ARCHIVE_VERSION) {
    throw new Error("This backup was made by a newer version of the app");
  }
  if (value.archiveVersion !== BACKUP_ARCHIVE_VERSION) throw new Error("Unsupported backup archive format or version");
  if (value.schemaVersion !== NOTEBOOK_SCHEMA_VERSION) throw new Error("Unsupported notebook schema version");
  if (!validTime(value.exportedAt)) throw new Error("Invalid backup timestamp");
  if (!BACKUP_SCOPES.includes(value.scope as BackupScope)) throw new Error("Invalid backup scope");
  if (!record(value.assets)) throw new Error("Invalid asset index");
  return { ...value, publications: parseBackupPublications(value.publications) } as BackupNotebook;
}

function idList(value: unknown, max: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max || value.some((id) => typeof id !== "string" || !itemId.test(id))) {
    throw new Error("Invalid selection");
  }
  return [...new Set(value as string[])];
}

export function parseBackupExportOptions(value: unknown): BackupExportOptions {
  const raw = record(value) ? value : {};
  const scope = (raw.scope ?? "full") as BackupScope;
  if (!BACKUP_SCOPES.includes(scope)) throw new Error("Invalid export scope");
  const entryIds = scope === "entries" ? idList(raw.entryIds, 10_000) : [];
  const folderIds = scope === "entries" ? idList(raw.folderIds, 10_000) : [];
  if (scope === "entries" && !entryIds.length && !folderIds.length) throw new Error("Select at least one entry or folder to export");
  return {
    scope, entryIds, folderIds,
    includePublications: scope === "full" && raw.includePublications !== false,
    includeSource: scope !== "settings" && raw.includeSource === true,
  };
}

export function parseBackupImportOptions(value: unknown): BackupImportOptions {
  const raw = record(value) ? value : {};
  const mode = raw.mode ?? "all";
  const conflict = (raw.conflict ?? "copy") as BackupConflictMode;
  if (mode !== "all" && mode !== "entries") throw new Error("Invalid import mode");
  if (!BACKUP_CONFLICT_MODES.includes(conflict)) throw new Error("Invalid conflict choice");
  return { mode, conflict, publicationIds: idList(raw.publicationIds, MAX_COMPILE_EXPORTS) };
}

/** Expand a selection: chosen folders bring their subtree, and chosen entries bring their parent folders. */
export function selectBackupEntries(
  folders: Record<string, { parentId?: string | null }>,
  entries: Record<string, { folderId?: string | null; deletedAt?: string | null }>,
  selection: { entryIds: string[]; folderIds: string[] },
): { entryIds: Set<string>; folderIds: Set<string> } {
  const subtree = new Set(selection.folderIds.filter((id) => Object.hasOwn(folders, id)));
  const children = new Map<string, string[]>();
  for (const [id, folder] of Object.entries(folders)) {
    if (folder.parentId) children.set(folder.parentId, [...(children.get(folder.parentId) || []), id]);
  }
  for (const id of subtree) for (const child of children.get(id) || []) subtree.add(child);
  const chosen = new Set(selection.entryIds);
  const entryIds = new Set<string>();
  const folderIds = new Set(subtree);
  for (const [id, entry] of Object.entries(entries)) {
    if (entry.deletedAt || !(chosen.has(id) || (entry.folderId && subtree.has(entry.folderId)))) continue;
    entryIds.add(id);
    if (entry.folderId && Object.hasOwn(folders, entry.folderId)) folderIds.add(entry.folderId);
  }
  for (const id of folderIds) {
    const parent = folders[id].parentId;
    if (parent && Object.hasOwn(folders, parent)) folderIds.add(parent);
  }
  return { entryIds, folderIds };
}

/** A PDF within the upload limit that starts with its header and ends with its trailer marker. */
export function isValidPdf(bytes: Uint8Array): boolean {
  const ascii = (part: Uint8Array) => String.fromCharCode(...part);
  return bytes.byteLength <= MAX_UPLOAD_BYTES && ascii(bytes.subarray(0, 5)) === "%PDF-" && ascii(bytes.subarray(-1024)).includes("%%EOF");
}
