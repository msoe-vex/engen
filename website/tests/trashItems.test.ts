import { beforeEach, expect, it, vi } from "vitest";
import { showNotification } from "../src/components/overlays/Notification";
import { trashItems } from "../src/lib/notebook/trashItems";

vi.mock("../src/components/overlays/Notification", () => ({ showNotification: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it("offers Undo for moved grades without restoring grades already trashed", async () => {
  const move = vi.fn().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true, alreadyTrashed: true });
  const restore = vi.fn().mockResolvedValue({ ok: true });
  const refresh = vi.fn();
  const deleted = await trashItems([{ id: "a", title: "A" }, { id: "b", title: "B" }], move, restore, refresh, vi.fn(), { singular: "Grade", plural: "grades" });
  expect(deleted).toEqual(["a"]);
  vi.mocked(showNotification).mock.calls[0][2]?.action?.onClick();
  await vi.waitFor(() => expect(restore).toHaveBeenCalledExactlyOnceWith("a"));
});

it("explains that restoring a publication does not reverse share-link changes", async () => {
  const restore = vi.fn().mockResolvedValue({ ok: true });
  await trashItems([{ id: "p", title: "Final" }], vi.fn().mockResolvedValue({ ok: true }), restore, vi.fn(), vi.fn(), {
    singular: "Version", plural: "versions", detail: "Undo restores the PDF only; any share-link changes remain.",
  });
  expect(vi.mocked(showNotification).mock.calls[0][0]).toContain("share-link changes remain");
  vi.mocked(showNotification).mock.calls[0][2]?.action?.onClick();
  await vi.waitFor(() => expect(restore).toHaveBeenCalledExactlyOnceWith("p"));
});
