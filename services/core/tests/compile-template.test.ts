import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
          entries: {},
          assets: {},
        },
      });
      expect(readFileSync(path.join(workDir, "main.tex"), "utf8")).toContain("\\usepackage{notebook}");
      expect(readFileSync(path.join(workDir, "notebook.sty"))).toEqual(readFileSync(path.join(templateDir, "notebook.sty")));
      expect(readFileSync(path.join(workDir, "fonts/inter/Inter-Regular.otf"))).toEqual(readFileSync(path.join(templateDir, "fonts/inter/Inter-Regular.otf")));
      expect(readFileSync(path.join(workDir, "latex/team.tex"), "utf8")).toContain("Example notebook");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
