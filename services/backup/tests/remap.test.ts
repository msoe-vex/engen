import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectBlockIds, remapTipTap } from "../src/remap.js";

describe("backup import remap", () => {
  it("rewrites image ids, copied block ids, and the links that point at them", () => {
    const link = { type: "link", attrs: { href: "#h1", resourceId: "h1", entryId: "e1" } };
    const doc = { type: "doc", content: [
      { type: "image", attrs: { filePath: "cloud:old", id: "old" } },
      { type: "heading", attrs: { id: "h1" }, content: [{ type: "text", text: "x", marks: [link, { type: "link", attrs: { href: "https://example.com/#h1" } }] }] },
    ] };
    const ids = new Map([["e1", "e2"]]);
    collectBlockIds(doc, { old: "new" }, true, ids);
    const h2 = ids.get("h1");
    assert.ok(h2 && h2 !== "h1");
    assert.deepEqual(remapTipTap(doc, { old: "new" }, ids), { type: "doc", content: [
      { type: "image", attrs: { filePath: "cloud:new", originalFilePath: "cloud:new", id: "new" } },
      { type: "heading", attrs: { id: h2 }, content: [{ type: "text", text: "x", marks: [
        { type: "link", attrs: { href: `#${h2}`, resourceId: h2, entryId: "e2" } },
        { type: "link", attrs: { href: "https://example.com/#h1" } },
      ] }] },
    ] });
    const kept = new Map<string, string>();
    collectBlockIds(doc, { old: "new" }, false, kept);
    assert.deepEqual([...kept], [["old", "new"]]);
  });
});
