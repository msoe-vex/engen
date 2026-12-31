import { describe, expect, it } from "vitest";
import {
  EMPTY_ENTRY_FILTERS,
  entryMatchesFilters,
  readCompileTagFilter,
} from "@/lib/notebook/entryFilters";
import type { EntryMeta } from "@/components/notebook/notebook-types";

const base: EntryMeta = {
  title: "Drive base redesign",
  folderId: null,
  order: 0,
  date: "2026-02-01",
  phase: "p1",
  authors: ["Ada", "Grace"],
};

const phases = { p1: "Ideate", p2: "Build" };

describe("entryMatchesFilters", () => {
  it("matches title, authors, date, and phase name locally", () => {
    expect(entryMatchesFilters(base, "redesign", EMPTY_ENTRY_FILTERS, phases)).toBe(true);
    expect(entryMatchesFilters(base, "grace", EMPTY_ENTRY_FILTERS, phases)).toBe(true);
    expect(entryMatchesFilters(base, "2026-02", EMPTY_ENTRY_FILTERS, phases)).toBe(true);
    expect(entryMatchesFilters(base, "ideate", EMPTY_ENTRY_FILTERS, phases)).toBe(true);
  });

  it("does not invent body/content matches — only metadata fields", () => {
    expect(entryMatchesFilters(base, "tipTap body phrase", EMPTY_ENTRY_FILTERS, phases)).toBe(
      false
    );
  });

  it("honors phase and author filters", () => {
    expect(
      entryMatchesFilters(base, "", { ...EMPTY_ENTRY_FILTERS, phaseId: "p2" }, phases)
    ).toBe(false);
    expect(
      entryMatchesFilters(base, "", { ...EMPTY_ENTRY_FILTERS, author: "Ada" }, phases)
    ).toBe(true);
    expect(
      entryMatchesFilters(base, "", { ...EMPTY_ENTRY_FILTERS, author: "Nobody" }, phases)
    ).toBe(false);
  });
});

describe("readCompileTagFilter", () => {
  it("reads comma-separated tags and rejects input over the limits", () => {
    expect(readCompileTagFilter(" Design, ,build ", "")).toEqual({ include: ["design", "build"], exclude: [] });
    expect(readCompileTagFilter("x".repeat(41), "")).toBeNull();
  });
});
