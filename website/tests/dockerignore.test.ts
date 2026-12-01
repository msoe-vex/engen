import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("repo-root .dockerignore", () => {
  it("excludes node_modules so COPY website/ cannot replace shared dir with symlink", () => {
    const text = readFileSync(resolve(process.cwd(), "../.dockerignore"), "utf8");
    expect(text).toMatch(/^\*\*\/node_modules$/m);
    expect(text).toMatch(/^\*\*\/\.next$/m);
  });
});
