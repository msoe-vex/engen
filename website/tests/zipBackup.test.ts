import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { exportNotebookZipV5, importNotebookZip, notebookImportPatch } from "../src/lib/export/zipV5";
import { NOTEBOOK_SCHEMA_VERSION, type NotebookSummary } from "@engineering-notebook/shared";

const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] };
const summary: NotebookSummary = {
  schemaVersion: NOTEBOOK_SCHEMA_VERSION,
  orgId: "org",
  name: "Notebook",
  folders: {},
  access: { mode: "restricted", teamIds: ["private-team"], userIds: ["private-user"] },
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("notebook ZIP backup", () => {
  it("uses notebook.json and preserves the complete TipTap document on import", async () => {
    const blob = await exportNotebookZipV5({ summary, entries: {}, tipTapByEntryId: { entry: doc } });
    const bytes = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("notebook.json")).not.toBeNull();
    expect(zip.file("notebook.v5.json")).toBeNull();
    expect(JSON.parse(await zip.file("notebook.json")!.async("string"))).not.toHaveProperty("access");
    const result = await importNotebookZip(bytes, "org", "Notebook");
    expect(result.tipTapByEntryId.entry).toEqual(doc);
  });

  it("accepts old v5 filenames and wrapped entry documents", async () => {
    const zip = new JSZip();
    zip.file("notebook.v5.json", JSON.stringify({ schemaVersion: 5, name: "Old", folders: {}, entries: {} }));
    zip.file("entries/entry.json", JSON.stringify({ content: doc }));
    const bytes = await zip.generateAsync({ type: "arraybuffer" });
    const result = await importNotebookZip(bytes, "org", "Notebook");
    expect(result.summary.name).toBe("Old");
    expect(result.tipTapByEntryId.entry).toEqual(doc);
  });

  it("imports editable settings without changing destination access", () => {
    const patch = notebookImportPatch({ ...summary, logoAssetId: "old-logo" }, "Fallback", new Map([["old-logo", "new-logo"]]));
    expect(patch).not.toHaveProperty("access");
    expect(patch.logoAssetId).toBe("new-logo");
  });
});
