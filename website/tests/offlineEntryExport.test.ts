import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { exportOfflineEntry } from "@/lib/notebook/offlineEntryExport";

describe("offline entry recovery export", () => {
  it("includes readable content and a recoverable Yjs update without account identifiers", () => {
    const source = new Y.Doc();
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText();
    text.insert(0, "Offline work");
    paragraph.insert(0, [text]);
    source.getXmlFragment("default").insert(0, [paragraph]);
    const exported = JSON.parse(exportOfflineEntry({ accountId: "private-account", documentName: "entry-doc", update: Y.encodeStateAsUpdate(source), pending: true, initialized: true }));
    expect(JSON.stringify(exported.content)).toContain("Offline work");
    expect(JSON.stringify(exported)).not.toContain("private-account");
    const restored = new Y.Doc();
    Y.applyUpdate(restored, Uint8Array.from(atob(exported.yjsUpdateBase64), (char) => char.charCodeAt(0)));
    expect(restored.getXmlFragment("default").toString()).toContain("Offline work");
  });
});
