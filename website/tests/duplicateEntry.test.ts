import { beforeEach, describe, expect, it, vi } from "vitest";
import { cloudApi } from "../src/lib/api/api";
import { duplicateEntry } from "../src/lib/notebook/duplicateEntry";
import { getLocalDateString } from "../src/lib/utils";
import type { EntryMeta } from "../src/components/notebook/notebook-types";

vi.mock("../src/lib/api/api", () => ({ cloudApi: { getEntryContent: vi.fn(), createEntry: vi.fn(), putEntryContent: vi.fn() } }));

describe("duplicate entry", () => {
  const entry: EntryMeta = { title: "Design", folderId: "f1", order: 3, date: getLocalDateString(), phase: "p1", authors: ["Ada"] };
  beforeEach(() => vi.clearAllMocks());

  it("copies source content and metadata into a new entry", async () => {
    vi.mocked(cloudApi.getEntryContent).mockResolvedValue({ type: "doc" });
    vi.mocked(cloudApi.createEntry).mockResolvedValue({ id: "copy" });
    vi.mocked(cloudApi.putEntryContent).mockResolvedValue({});
    await expect(duplicateEntry("org", "nb", "source", entry, { source: entry })).resolves.toBe("copy");
    expect(cloudApi.createEntry).toHaveBeenCalledWith("org", "nb", expect.objectContaining({ title: "Design (copy)", folderId: "f1", phase: "p1", authors: ["Ada"], order: 4 }));
    expect(cloudApi.putEntryContent).toHaveBeenCalledWith("org", "nb", "copy", { type: "doc" });
  });

  it("does not create a blank copy when reading the source fails", async () => {
    vi.mocked(cloudApi.getEntryContent).mockRejectedValue(new Error("offline"));
    await expect(duplicateEntry("org", "nb", "source", entry, { source: entry })).rejects.toThrow("offline");
    expect(cloudApi.createEntry).not.toHaveBeenCalled();
  });
});
