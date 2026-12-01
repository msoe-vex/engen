import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const legalDir = resolve(process.cwd(), "public/content/legal");

describe("legal markdown (Docker-safe public path)", () => {
  it("ships privacy + terms under public/content/legal", () => {
    for (const name of ["privacy-policy.md", "terms-of-service.md"]) {
      const path = resolve(legalDir, name);
      expect(existsSync(path), path).toBe(true);
      const text = readFileSync(path, "utf8");
      expect(text.length).toBeGreaterThan(200);
      expect(text).toMatch(/^# /m);
    }
  });

  it("does not leave stale src/content/legal copies", () => {
    expect(existsSync(resolve(process.cwd(), "src/content/legal"))).toBe(false);
  });
});
