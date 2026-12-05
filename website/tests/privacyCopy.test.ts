import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("privacy disclosures and local fonts", () => {
  it("uses bundled fonts and discloses the minimum age and copyright contact", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toContain("next/font/local");
    expect(layout).not.toContain("next/font/google");
    expect(existsSync("public/notebook-template/fonts/inter/Inter-Regular.otf")).toBe(true);
    expect(existsSync("public/notebook-template/fonts/inconsolata/Inconsolata-Regular.otf")).toBe(true);
    const terms = readFileSync("public/content/legal/terms-of-service.md", "utf8");
    const privacy = readFileSync("public/content/legal/privacy-policy.md", "utf8");
    expect(terms).toContain("at least 13 years old");
    expect(privacy).toContain("at least 13 years old");
    expect(terms).toContain("accounts@msoevex.com");
    expect(terms).toContain("rights or permissions needed to upload and share media");
  });
});
