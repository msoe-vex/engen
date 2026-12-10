import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import type { OfflineEntry } from "./offlineEntryCache";

/** Include both human-inspectable editor content and the original Yjs update for recovery. */
export function exportOfflineEntry(entry: OfflineEntry): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, entry.update);
    let binary = "";
    for (const byte of entry.update) binary += String.fromCharCode(byte);
    return JSON.stringify({
      format: "engen-offline-entry-recovery",
      version: 1,
      documentName: entry.documentName,
      content: yDocToProsemirrorJSON(doc, "default"),
      yjsUpdateBase64: btoa(binary),
    }, null, 2);
  } finally {
    doc.destroy();
  }
}
