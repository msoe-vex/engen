import { beforeEach, describe, expect, it, vi } from "vitest";
import { cloudApi } from "../src/lib/api/api";
import { showNotification } from "../src/components/overlays/Notification";
import { entryTrashKey, isEntryTrashPending, setEntryTrashPending, trashEntries } from "../src/lib/notebook/trashItems";

vi.mock("../src/lib/api/api", () => ({ cloudApi: { deleteEntry: vi.fn(), restoreEntry: vi.fn() } }));
vi.mock("../src/components/overlays/Notification", () => ({ showNotification: vi.fn() }));

describe("entry Trash undo", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

  it("keeps an open entry in transition until navigation after a successful delete", async () => {
    vi.stubGlobal("window", { location: { pathname: "/org/org/notebook/nb/entry/a" } });
    let resolveDelete!: (value: { ok: boolean }) => void;
    vi.mocked(cloudApi.deleteEntry).mockReturnValue(new Promise((resolve) => { resolveDelete = resolve; }));
    const key = entryTrashKey("org", "nb", "a");
    const operation = trashEntries("org", "nb", [{ id: "a", title: "First" }], vi.fn(), vi.fn());
    expect(isEntryTrashPending(key)).toBe(true);
    resolveDelete({ ok: true });
    await operation;
    expect(isEntryTrashPending(key)).toBe(true);
    setEntryTrashPending(key, false);
    expect(isEntryTrashPending(key)).toBe(false);
  });

  it("clears the open entry transition after a failed or already-trashed delete", async () => {
    vi.stubGlobal("window", { location: { pathname: "/org/org/notebook/nb/entry/a" } });
    const key = entryTrashKey("org", "nb", "a");
    vi.mocked(cloudApi.deleteEntry).mockRejectedValueOnce(new Error("offline"));
    await trashEntries("org", "nb", [{ id: "a", title: "First" }], vi.fn(), vi.fn());
    expect(isEntryTrashPending(key)).toBe(false);
    vi.mocked(cloudApi.deleteEntry).mockResolvedValueOnce({ ok: true, alreadyTrashed: true });
    await trashEntries("org", "nb", [{ id: "a", title: "First" }], vi.fn(), vi.fn());
    expect(isEntryTrashPending(key)).toBe(false);
  });

  it("offers undo only for entries successfully moved in a partial bulk failure", async () => {
    vi.mocked(cloudApi.deleteEntry).mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(cloudApi.restoreEntry).mockResolvedValue({});
    const refresh = vi.fn();
    const setError = vi.fn();
    const deleted = await trashEntries("org", "nb", [{ id: "a", title: "First" }, { id: "b", title: "Second" }], refresh, setError);
    expect(deleted).toEqual(["a"]);
    expect(setError).toHaveBeenCalledWith(expect.stringContaining("offline"));
    const options = vi.mocked(showNotification).mock.calls[0][2];
    expect(options?.action?.label).toBe("Undo");
    options?.action?.onClick();
    await vi.waitFor(() => expect(cloudApi.restoreEntry).toHaveBeenCalledWith("org", "nb", "a"));
    expect(cloudApi.restoreEntry).not.toHaveBeenCalledWith("org", "nb", "b");
  });

  it("reports a failed undo and refreshes instead of claiming success", async () => {
    vi.mocked(cloudApi.deleteEntry).mockResolvedValue({ ok: true });
    vi.mocked(cloudApi.restoreEntry).mockRejectedValue(new Error("restore failed"));
    const refresh = vi.fn();
    const setError = vi.fn();
    await trashEntries("org", "nb", [{ id: "a", title: "First" }], refresh, setError);
    vi.mocked(showNotification).mock.calls[0][2]?.action?.onClick();
    await vi.waitFor(() => expect(setError).toHaveBeenCalledWith(expect.stringContaining("restore failed")));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does not offer to undo an entry already trashed by someone else", async () => {
    vi.mocked(cloudApi.deleteEntry).mockResolvedValue({ ok: true, alreadyTrashed: true });
    expect(await trashEntries("org", "nb", [{ id: "a", title: "First" }], vi.fn(), vi.fn())).toEqual([]);
    expect(showNotification).not.toHaveBeenCalled();
  });
});
