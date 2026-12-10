import { describe, expect, it, vi } from "vitest";
import { calendarListDates, calendarPhaseIndicators, calendarInsertionIndex, createCalendarEntry } from "@/lib/notebook/calendarList";

describe("calendar list dates", () => {
  it("orders populated dates newest first and puts undated last", () => {
    const groups = { "2025-01-01": ["a"], "__undated__": ["b"], "2026-02-01": ["c", "d"], "2024-01-01": [] };
    expect(calendarListDates(groups, "__undated__")).toEqual(["2026-02-01", "2025-01-01", "__undated__"]);
    expect(groups["2026-02-01"]).toEqual(["c", "d"]);
  });

  it("includes a selected empty date in chronological order", () => {
    expect(calendarListDates({ "2026-02-01": ["a"], "2026-01-01": [], "__undated__": [] }, "__undated__", "2026-01-01")).toEqual(["2026-02-01", "2026-01-01"]);
  });

  it("omits an empty undated group and handles an empty calendar", () => {
    expect(calendarListDates({ "__undated__": [] }, "__undated__")).toEqual([]);
  });
});

describe("month phase indicators", () => {
  it("deduplicates phases, skips missing colors, and counts overflow", () => {
    const cards = { a: { phaseId: "a", color: "red" }, b: { phaseId: "a", color: "red" }, c: { phaseId: "c", color: "blue" }, d: { phaseId: "d", color: "green" }, e: { phaseId: "e", color: "gold" }, f: { phaseId: "f" } };
    expect(calendarPhaseIndicators(["a", "b", "c", "d", "e", "f"], cards)).toEqual({ colors: ["red", "blue", "green"], overflow: 1 });
    expect(calendarPhaseIndicators([], cards)).toEqual({ colors: [], overflow: 0 });
  });
});

describe("calendar entry creation", () => {
  it("keeps the calendar in transition through navigation and ignores duplicate clicks", async () => {
    let resolve!: (id: string) => void;
    const create = vi.fn(() => new Promise<string>((done) => { resolve = done; }));
    const state = { current: false };
    const setCreating = vi.fn();
    const open = vi.fn();
    const first = createCalendarEntry(state, setCreating, create, open, vi.fn());
    await createCalendarEntry(state, setCreating, create, open, vi.fn());
    expect(create).toHaveBeenCalledTimes(1);
    expect(setCreating).toHaveBeenCalledWith(true);
    resolve("new-entry");
    await first;
    expect(open).toHaveBeenCalledWith("new-entry");
    expect(setCreating).toHaveBeenCalledTimes(1);
  });

  it("returns to the calendar and reports a failed create", async () => {
    const state = { current: false };
    const setCreating = vi.fn();
    const onError = vi.fn();
    const open = vi.fn();
    await createCalendarEntry(state, setCreating, async () => { throw new Error("offline"); }, open, onError);
    expect(state.current).toBe(false);
    expect(setCreating.mock.calls).toEqual([[true], [false]]);
    expect(open).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("calendar insertion position", () => {
  it("places the marker before, between, or after other rows", () => {
    expect(calendarInsertionIndex([10, 30, 50], 5)).toBe(0);
    expect(calendarInsertionIndex([10, 30, 50], 20)).toBe(1);
    expect(calendarInsertionIndex([10, 30, 50], 60)).toBe(3);
    expect(calendarInsertionIndex([], 5)).toBe(0);
    expect(calendarInsertionIndex([10], null)).toBe(1);
  });
});
