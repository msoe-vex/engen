import { NOTEBOOK_SCHEMA_VERSION } from "./types.js";

export const BACKUP_FORMAT = "engen-notebook-backup";
export const BACKUP_ARCHIVE_VERSION = 1;

/** New backup format; legacy v5 ZIPs do not have this manifest. */
export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  archiveVersion: typeof BACKUP_ARCHIVE_VERSION;
  notebookSchemaVersion: typeof NOTEBOOK_SCHEMA_VERSION;
  exportedAt: string;
  notebook: "notebook.json";
  entriesDirectory: "entries/";
  assetsIndex: "assets/index.json";
  latexDirectory: "latex/";
  publications: string[];
};

/** Validate paths before any archive entry is selected or extracted. */
export function parseBackupManifest(value: unknown): BackupManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid backup manifest");
  const manifest = value as Record<string, unknown>;
  if (manifest.format !== BACKUP_FORMAT || manifest.archiveVersion !== BACKUP_ARCHIVE_VERSION) {
    throw new Error("Unsupported backup archive format or version");
  }
  if (manifest.notebookSchemaVersion !== NOTEBOOK_SCHEMA_VERSION) throw new Error("Unsupported notebook schema version");
  if (typeof manifest.exportedAt !== "string" || !Number.isFinite(Date.parse(manifest.exportedAt))) throw new Error("Invalid backup timestamp");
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
