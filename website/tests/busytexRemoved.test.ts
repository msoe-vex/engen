import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const websiteRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(websiteRoot, "..");

describe("BusyTeX hard cut (#34)", () => {
  it("does not keep texlyre-busytex or BusyTeX escape flag in package/config", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(websiteRoot, "package.json"), "utf8")
    ) as {
      dependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    expect(pkg.dependencies?.["texlyre-busytex"]).toBeUndefined();
    expect(pkg.scripts?.["download:busytex"]).toBeUndefined();

    expect(fs.existsSync(path.join(websiteRoot, "src/lib/latex/busytex.ts"))).toBe(false);
    expect(
      fs.existsSync(path.join(websiteRoot, "src/lib/export/compileCloudNotebook.ts"))
    ).toBe(false);
    expect(fs.existsSync(path.join(websiteRoot, "scripts/download-busytex.ts"))).toBe(false);
    expect(
      fs.existsSync(path.join(repoRoot, "infra/scripts/upload-busytex-assets.ts"))
    ).toBe(false);
    expect(
      fs.existsSync(path.join(repoRoot, "services/core/src/routes/staticAssets.ts"))
    ).toBe(false);

    const nextConfig = fs.readFileSync(path.join(websiteRoot, "next.config.ts"), "utf8");
    expect(nextConfig).not.toMatch(/busytex/i);
    expect(nextConfig).not.toMatch(/ALLOW_BUSYTEX/);

    const pathsTs = fs.readFileSync(
      path.join(repoRoot, "packages/shared/src/paths.ts"),
      "utf8"
    );
    expect(pathsTs).not.toMatch(/busytex/i);
    expect(pathsTs).not.toMatch(/latexTemplate/);
  });
});
