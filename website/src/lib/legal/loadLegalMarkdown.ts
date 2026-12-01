import fs from "node:fs";
import path from "node:path";

export type LegalDocId = "privacy-policy" | "terms-of-service";

/**
 * Legal markdown lives under `public/content/legal/` so production Docker images
 * (which copy `public/` but not `src/`) can read the files at runtime.
 */
export function loadLegalMarkdown(id: LegalDocId): string {
  const filePath = path.join(process.cwd(), "public/content/legal", `${id}.md`);
  return fs.readFileSync(filePath, "utf8");
}
