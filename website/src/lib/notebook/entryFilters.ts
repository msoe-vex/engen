import { parseCompileTagFilter, type CompileTagFilter } from "@engineering-notebook/shared";
import type { EntryMeta } from "@/components/notebook/notebook-types";

export type EntryFilters = {
  phaseId: string | null;
  author: string | null;
  dateFrom: string;
  dateTo: string;
  /** null = all, entries = non-templates, templates = templates only */
  kind: "all" | "entries" | "templates";
  /** Only entries with unresolved comment threads. */
  hasOpenComments: boolean;
  tag: string | null;
};

export const EMPTY_ENTRY_FILTERS: EntryFilters = {
  phaseId: null,
  author: null,
  dateFrom: "",
  dateTo: "",
  kind: "all",
  hasOpenComments: false,
  tag: null,
};

/**
 * Explorer filter uses already-loaded entry metadata only.
 * Full-text TipTap body search is intentionally out of scope (ADR-012).
 */
export function entryMatchesFilters(
  e: EntryMeta,
  q: string,
  filters: EntryFilters,
  phaseNames: Record<string, string>
): boolean {
  if (filters.kind === "entries" && e.isTemplate) return false;
  if (filters.kind === "templates" && !e.isTemplate) return false;
  if (filters.phaseId !== null && (e.phase ?? null) !== filters.phaseId) return false;
  if (filters.author) {
    const authors = e.authors || [];
    if (!authors.includes(filters.author)) return false;
  }
  if (filters.tag) {
    const tags = e.tags || [];
    if (!tags.some((tag) => tag.key === filters.tag || tag.name.toLowerCase() === filters.tag!.toLowerCase())) return false;
  }
  if (filters.hasOpenComments) {
    if (!(e.openCommentCount && e.openCommentCount > 0)) return false;
  }
  if (filters.dateFrom || filters.dateTo) {
    if (e.isTemplate) return false;
    const d = e.date || (e.createdAt ? e.createdAt.slice(0, 10) : "");
    if (!d) return false;
    if (filters.dateFrom && d < filters.dateFrom) return false;
    if (filters.dateTo && d > filters.dateTo) return false;
  }
  if (!q) return true;
  const haystacks = [
    e.title || "",
    (e.authors || []).join(" "),
    e.date || "",
    e.phase ? phaseNames[e.phase] || e.phase : "",
  ];
  return haystacks.some((h) => h.toLowerCase().includes(q));
}

/** Comma-separated compile filter inputs; null when they exceed the tag limits. */
export function readCompileTagFilter(include: string, exclude: string): CompileTagFilter | null {
  const split = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
  try {
    return parseCompileTagFilter({ include: split(include), exclude: split(exclude) });
  } catch {
    return null;
  }
}
