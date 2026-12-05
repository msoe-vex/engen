import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("narrow-screen object names", () => {
  it.each([
    ["src/app/(app)/page.tsx", "{nb.title || nb.name}"],
    ["src/app/(app)/page.tsx", "{org.name}"],
    ["src/app/(app)/org/[orgId]/page.tsx", "{nb.title || nb.name}"],
    ["src/app/(app)/org/[orgId]/people/page.tsx", "{m.displayName || m.email || \"Member\"}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/members/page.tsx", "{row.name}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/members/page.tsx", "{row.title || \"Member\"}"],
  ])("wraps %s: %s", (file, content) => {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    const beforeContent = source.slice(0, source.indexOf(content));
    expect(beforeContent.slice(beforeContent.lastIndexOf("className="))).toContain("break-words");
  });
});
