import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("PDF compiler sandbox flags (#47 S6)", () => {
  it("compile worker keeps -no-shell-escape in argv", () => {
    const src = readFileSync(
      path.join(root, "services/compile/src/latexArgs.ts"),
      "utf8"
    );
    expect(src).toContain('"-no-shell-escape"');
    expect(src).toContain('"--nosocket"');
    expect(src).not.toContain('"-shell-escape"');
  });
});
