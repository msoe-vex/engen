import { describe, expect, it } from "vitest";
import {
  activePhaseIds,
  mergeMetadataValidationErrors,
  shouldResyncValidationOnPhaseChange,
  validateEntryMetadataFields,
} from "@engineering-notebook/shared";

const completeEntry = {
  title: "Build log",
  authors: ["Ada"],
  date: "2026-01-15",
  phase: null as string | null,
};

describe("activePhaseIds", () => {
  it("excludes soft-deleted phases", () => {
    expect(
      activePhaseIds({
        a: { name: "Ideate", order: 0 },
        b: { name: "Gone", order: 1, deletedAt: "2026-01-01T00:00:00Z" },
      })
    ).toEqual(["a"]);
  });
});

describe("shouldResyncValidationOnPhaseChange", () => {
  it("resyncs when phases go from empty to non-empty (0 -> N)", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        {},
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1 } }
      )
    ).toBe(true);
  });

  it("does not resync when adding a phase to an existing non-empty list (N -> N+1)", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        { p1: { name: "Ideate", order: 0 } },
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1 } }
      )
    ).toBe(false);
  });

  it("does not resync on reorder-only changes", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1 } },
        { p1: { name: "Ideate", order: 1 }, p2: { name: "Build", order: 0 } }
      )
    ).toBe(false);
  });

  it("resyncs when a phase is removed", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1 } },
        { p1: { name: "Ideate", order: 0 } }
      )
    ).toBe(true);
  });

  it("resyncs when a phase is soft-deleted (active set shrinks)", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1 } },
        {
          p1: { name: "Ideate", order: 0 },
          p2: { name: "Build", order: 1, deletedAt: "2026-02-01T00:00:00Z" },
        }
      )
    ).toBe(true);
  });

  it("resyncs when restoring a soft-deleted phase into a non-empty active set", () => {
    expect(
      shouldResyncValidationOnPhaseChange(
        {
          p1: { name: "Ideate", order: 0 },
          p2: { name: "Build", order: 1, deletedAt: "2026-02-01T00:00:00Z" },
        },
        { p1: { name: "Ideate", order: 0 }, p2: { name: "Build", order: 1, deletedAt: null } }
      )
    ).toBe(true);
  });
});

describe("validateEntryMetadataFields phase rules", () => {
  it("does not require phase when no active phases exist", () => {
    expect(validateEntryMetadataFields(completeEntry, {})).toEqual([]);
    expect(
      validateEntryMetadataFields(completeEntry, {
        gone: { name: "X", order: 0, deletedAt: "2026-01-01T00:00:00Z" },
      })
    ).toEqual([]);
  });

  it("requires a valid phase when active phases exist", () => {
    expect(
      validateEntryMetadataFields(completeEntry, { p1: { name: "Ideate", order: 0 } })
    ).toEqual(["Entry phase is required."]);
    expect(
      validateEntryMetadataFields(
        { ...completeEntry, phase: "p1" },
        { p1: { name: "Ideate", order: 0 } }
      )
    ).toEqual([]);
  });

  it("marks an entry invalid when its phase is trashed, even if no active phases remain", () => {
    const entry = { ...completeEntry, phase: "gone" };
    expect(validateEntryMetadataFields(entry, { gone: { name: "X", order: 0, deletedAt: "2026-01-01" } })).toContain("Entry phase is required.");
    expect(validateEntryMetadataFields(entry, {})).toContain("Entry phase is required.");
    expect(validateEntryMetadataFields(entry, { gone: { name: "X", order: 0 } })).toEqual([]);
  });

  it("entry meta change resync merges metadata errors and keeps content errors", () => {
    const meta = validateEntryMetadataFields(completeEntry, {
      p1: { name: "Ideate", order: 0 },
    });
    const merged = mergeMetadataValidationErrors(
      ["Entry title is required.", "Image caption is required.", "Broken link"],
      meta
    );
    expect(merged.validationErrors).toEqual([
      "Entry phase is required.",
      "Image caption is required.",
      "Broken link",
    ]);
    expect(merged.isValid).toBe(false);
  });
});
