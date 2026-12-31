import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildWorkspace } from "../src/buildWorkspace.js";

const templateDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../template");

describe("compile workspace settings", () => {
  it("writes sections in the saved order and applies table style", () => {
    const workDir = mkdtempSync(path.join(os.tmpdir(), "compile-workspace-"));
    try {
      buildWorkspace({
        workDir,
        templateDir,
        snapshot: {
          orgId: "org", notebookId: "notebook", notebook: { id: "notebook", title: "Notebook" }, members: [], assets: {},
          entries: { entry: { title: "Entry", date: "2026-01-01", tipTap: { type: "doc", content: [] } } },
        },
        settings: {
          version: 1, sections: ["entries", "title"], pageSize: "letter", margin: "narrow",
          fontSize: 11, accentColor: "112233", tableStyle: "plain",
        },
      });
      const main = readFileSync(path.join(workDir, "main.tex"), "utf8");
      assert.match(main, /\\documentclass\[11pt\]\{article\}/);
      assert.match(main, /letterpaper/);
      assert.match(main, /\\definecolor\{linkblue\}\{HTML\}\{112233\}/);
      assert.match(main, /\\notebooktablestretch/);
      assert.ok(main.indexOf("\\input{latex/entries.tex}") < main.indexOf("\\maketeamtitle"));
      assert.equal(main.includes("\\tableofcontents"), false);
      assert.equal(main.includes("\\phaselegend"), false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
