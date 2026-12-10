import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildWorkspace } from "./buildWorkspace.js";
import { LATEX_ARGS } from "./latexArgs.js";

const workDir = mkdtempSync(path.join(os.tmpdir(), "pdf-smoke-"));
try {
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC", "base64");
  buildWorkspace({
    workDir,
    templateDir: process.env.TEMPLATE_DIR || path.resolve("template"),
    snapshot: {
      orgId: "test", notebookId: "test", notebook: { id: "test", title: "Example notebook" }, members: [],
      assets: { image: { contentType: "image/png", bytes: image } },
      entries: { example: {
        title: "Example entry", date: "2026-01-01", assetIds: ["image"],
        tipTap: { type: "doc", content: [
          { type: "paragraph", content: [{ type: "text", text: "Text, café, emoji 😀 🚀" }, { type: "inlineMath", attrs: { latex: "E=mc^2" } }] },
          { type: "image", attrs: { filePath: "cloud:image", title: "Image" } },
          { type: "rawLatex", content: [{ type: "text", text: "\\directlua{pcall(os.execute, 'touch shell-escape-succeeded')}" }] },
        ] },
      } },
    },
  });
  for (let pass = 0; pass < 2; pass++) {
    execFileSync("lualatex", [...LATEX_ARGS], { cwd: workDir, stdio: "ignore" });
  }
  const log = readFileSync(path.join(workDir, "main.log"), "utf8");
  if (existsSync(path.join(workDir, "shell-escape-succeeded"))) throw new Error("Shell escape was not blocked");
  if (/Missing character:/i.test(log)) throw new Error(`Missing glyphs in PDF:\n${log.match(/^.*Missing character:.*$/gm)?.join("\n")}`);
  if (!readFileSync(path.join(workDir, "main.pdf")).subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("PDF missing");
  console.log("PDF smoke test passed");
} catch (error) {
  try { console.error(readFileSync(path.join(workDir, "main.log"), "utf8").slice(-5000)); } catch { /* no log yet */ }
  throw error;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
