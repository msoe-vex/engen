import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildWorkspace } from "../../compile/src/buildWorkspace.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("compile service template", () => {
  it("builds an isolated workspace with the service template and fonts", () => {
    const workDir = mkdtempSync(path.join(os.tmpdir(), "engen-template-test-"));
    const templateDir = path.join(root, "services/compile/template");
    try {
      buildWorkspace({
        workDir,
        templateDir,
        snapshot: {
          orgId: "org",
          notebookId: "notebook",
          notebook: { id: "notebook", title: "Example notebook" },
          members: [],
          entries: {
            visible: { title: "Visible", tipTap: { type: "doc", content: [] } },
            hidden: { title: "Hidden", hidden: true, tipTap: { type: "doc", content: [] } },
          },
          assets: {},
        },
      });
      expect(readFileSync(path.join(workDir, "main.tex"), "utf8")).toContain("\\usepackage{notebook}");
      expect(readFileSync(path.join(workDir, "notebook.sty"))).toEqual(readFileSync(path.join(templateDir, "notebook.sty")));
      expect(statSync(path.join(workDir, "fonts/inter/Inter-Regular.otf")).size).toBe(statSync(path.join(templateDir, "fonts/inter/Inter-Regular.otf")).size);
      expect(readFileSync(path.join(workDir, "latex/team.tex"), "utf8")).toContain("Example notebook");
      const entries = readFileSync(path.join(workDir, "latex/entries.tex"), "utf8");
      expect(entries).toContain("visible.tex");
      expect(entries).not.toContain("hidden.tex");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});

it("uses shared archive paths in generated source without writing outside the workspace", () => {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "engen-template-assets-"));
  try {
    buildWorkspace({
      workDir,
      templateDir: path.join(root, "services/compile/template"),
      assetPaths: { image: "../assets/blobs/image.png" },
      snapshot: {
        orgId: "org", notebookId: "notebook", notebook: { id: "notebook" }, members: [],
        assets: { image: { contentType: "image/png", bytes: Buffer.from("image") } },
        entries: { entry: { tipTap: { type: "doc", content: [{ type: "image", attrs: { filePath: "cloud:image" } }] } } },
      },
    });
    expect(readFileSync(path.join(workDir, "latex/entries/entry.tex"), "utf8")).toContain("../assets/blobs/image.png");
    expect(readFileSync(path.join(workDir, "data/assets/image.png"), "utf8")).toBe("image");
  } finally { rmSync(workDir, { recursive: true, force: true }); }
});
