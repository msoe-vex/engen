import { describe, expect, it } from "vitest";
import { isValidPdf, parseBackupExportOptions, parseBackupImportOptions, parseBackupManifest, parseBackupPublications } from "../../../packages/shared/src/backupManifest.js";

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

  it("applies export and import defaults", () => {
    expect(parseBackupExportOptions({})).toMatchObject({ scope: "full", includePublications: true, includeSource: false });
    expect(parseBackupExportOptions({ scope: "entries", entryIds: ["a"], includePublications: true }).includePublications).toBe(false);
    expect(parseBackupExportOptions({ scope: "settings", includeSource: true }).includeSource).toBe(false);
    expect(() => parseBackupExportOptions({ scope: "entries" })).toThrow("Select at least one");
    expect(parseBackupImportOptions(undefined)).toEqual({ mode: "all", conflict: "copy", publicationIds: [] });
    expect(() => parseBackupImportOptions({ publicationIds: Array.from({ length: 11 }, (_, i) => `p${i}`) })).toThrow();
  });

  it("checks publication paths, sizes, and PDF structure", () => {
    const item = { id: "p", createdAt: "2026-01-01", pdf: { path: "publications/p/notebook.pdf", sha256: "a".repeat(64), byteSize: 10 } };
    expect(parseBackupPublications([item])).toEqual([item]);
    expect(() => parseBackupPublications([{ ...item, pdf: { ...item.pdf, path: "other.pdf" } }])).toThrow();
    expect(() => parseBackupPublications([{ ...item, pdf: { ...item.pdf, byteSize: 65 * 1024 * 1024 } }])).toThrow();
    expect(isValidPdf(Buffer.from("%PDF-1.4\n%%EOF"))).toBe(true);
    expect(isValidPdf(Buffer.from("<html>%%EOF"))).toBe(false);
  });
});
