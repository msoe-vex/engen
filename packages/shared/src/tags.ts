/** Notebook-scoped entry tags. Keys are compared case-insensitively after Unicode NFKC. */

export type EntryTag = { key: string; name: string };

export const MAX_ENTRY_TAGS = 20;
export const MAX_TAG_NAME_LENGTH = 40;

export function normalizeTagName(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ");
}

export function tagKey(value: string): string {
  return normalizeTagName(value).toLocaleLowerCase("en-US");
}

export function parseEntryTags(input: unknown): EntryTag[] {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_ENTRY_TAGS) throw new Error("Invalid tags");
  const seen = new Set<string>();
  const tags: EntryTag[] = [];
  for (const item of input) {
    const name = typeof item === "string" ? item : item && typeof item === "object" && "name" in item ? String((item as { name: unknown }).name) : "";
    const normalized = normalizeTagName(name);
    if (!normalized || normalized.length > MAX_TAG_NAME_LENGTH) throw new Error("Invalid tags");
    const key = tagKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push({ key, name: normalized });
  }
  return tags;
}

export type CompileTagFilter = { include: string[]; exclude: string[] };

export function parseCompileTagFilter(input: unknown): CompileTagFilter {
  const value = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const read = (field: unknown) => parseEntryTags(Array.isArray(field) ? field : []).map((tag) => tag.key);
  return { include: read(value.include), exclude: read(value.exclude) };
}

export function entryMatchesCompileFilter(
  entry: { hidden?: boolean; isTemplate?: boolean; deletedAt?: string | null; tags?: EntryTag[] },
  filter: CompileTagFilter,
): boolean {
  if (entry.hidden || entry.isTemplate || entry.deletedAt) return false;
  const keys = new Set((entry.tags || []).map((tag) => tag.key));
  if (filter.exclude.some((key) => keys.has(key))) return false;
  if (!filter.include.length) return true;
  return filter.include.some((key) => keys.has(key));
}
