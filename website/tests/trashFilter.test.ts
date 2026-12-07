import { describe, expect, it } from "vitest";
import { matchesTrashFilter } from "../src/lib/notebook/trashFilter";

describe("trash filters", () => {
  const filter = { type: "grade" as const, name: "  DESIGN ", from: "2026-01-02", to: "2026-01-10" };
  it("matches type and name without case sensitivity and includes both date boundaries", () => {
    expect(matchesTrashFilter("grade", "Design Review", "2026-01-02T23:00:00Z", filter)).toBe(true);
    expect(matchesTrashFilter("grade", "Design Review", "2026-01-10T00:00:00Z", filter)).toBe(true);
    expect(matchesTrashFilter("rubric", "Design Review", "2026-01-02T00:00:00Z", filter)).toBe(false);
  });
  it("excludes missing or out-of-range dates when a date filter is active", () => {
    expect(matchesTrashFilter("grade", "Design", null, filter)).toBe(false);
    expect(matchesTrashFilter("grade", "Design", "2026-01-11T00:00:00Z", filter)).toBe(false);
  });
});
