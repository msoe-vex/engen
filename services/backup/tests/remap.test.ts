import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { remapTipTapAssetIds } from "../src/remap.js";

describe("backup import remap", () => {
  it("rewrites cloud image ids", () => {
    const doc = { type: "doc", content: [{ type: "image", attrs: { filePath: "cloud:old", id: "old" } }] };
    assert.deepEqual(remapTipTapAssetIds(doc, { old: "new" }), {
      type: "doc",
      content: [{ type: "image", attrs: { filePath: "cloud:new", originalFilePath: "cloud:new", id: "new" } }],
    });
  });
});
