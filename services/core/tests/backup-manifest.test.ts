import { describe, expect, it } from "vitest";
import { parseBackupManifest } from "../../../packages/shared/src/backupManifest.js";

const valid = {
  format: "engen-notebook-backup", archiveVersion: 1, notebookSchemaVersion: 5,
  exportedAt: "2026-01-01T00:00:00Z", notebook: "notebook.json", entriesDirectory: "entries/",
  assetsIndex: "assets/index.json", latexDirectory: "latex/",
  publications: ["publications/version-1/publication.json"],
};

describe("backup manifest", () => {
  it("accepts the supported format and rejects unknown versions", () => {
    expect(parseBackupManifest(valid).notebook).toBe("notebook.json");
    expect(() => parseBackupManifest({ ...valid, archiveVersion: 2 })).toThrow("Unsupported");
    expect(() => parseBackupManifest({ ...valid, notebookSchemaVersion: 6 })).toThrow("Unsupported");
  });

  it("rejects unsafe or duplicate publication paths and arbitrary archive paths", () => {
    expect(() => parseBackupManifest({ ...valid, notebook: "../notebook.json" })).toThrow("paths");
    expect(() => parseBackupManifest({ ...valid, publications: ["publications/../publication.json"] })).toThrow("publications");
    expect(() => parseBackupManifest({ ...valid, publications: [...valid.publications, ...valid.publications] })).toThrow("publications");
  });
});
