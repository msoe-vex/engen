import { describe, expect, it } from "vitest";
import { changedPublicationLabel } from "../src/lib/objectActions";

describe("publication rename", () => {
  it("does not save unchanged custom or generated labels", () => {
    expect(changedPublicationLabel("Final", "Final", " Final ")).toBeUndefined();
    expect(changedPublicationLabel(undefined, "Jan 1, 2026", "Jan 1, 2026")).toBeUndefined();
    expect(changedPublicationLabel(undefined, "Jan 1, 2026", " ")).toBeUndefined();
  });
  it("saves a changed label or clears an existing custom label", () => {
    expect(changedPublicationLabel("Final", "Final", " Draft ")).toBe("Draft");
    expect(changedPublicationLabel("Final", "Final", " ")).toBeNull();
  });
});
