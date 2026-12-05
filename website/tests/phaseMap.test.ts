import { expect, it } from "vitest";
import { updatePhases } from "../src/lib/notebook/phaseMap";

it("removes active phases while preserving legacy trashed phases", () => {
  const phase = { name: "Design", description: "", iconName: "Shapes", color: "#000000", order: 0 };
  const result = updatePhases([{ id: "kept", ...phase }], {
    kept: phase,
    removed: phase,
    legacy: { ...phase, deletedAt: "2026-01-01T00:00:00Z" },
  });
  expect(result).not.toHaveProperty("removed");
  expect(result.kept.deletedAt).toBeNull();
  expect(result.legacy.deletedAt).toBe("2026-01-01T00:00:00Z");
});
