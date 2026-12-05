import { describe, expect, it, vi } from "vitest";
import { getEntryActions, getNotebookActions, getNotebookContributorActions, getOrgActions, getOrgMemberActions, getTrashItemActions } from "../src/lib/objectActions";

describe("object actions", () => {
  it("allows export but blocks import and management actions for read-only notebooks", () => {
    const ctx = { canManage: true, isArchived: true, onOpen: vi.fn(), onExport: vi.fn(), onToggleArchive: vi.fn() };
    const archived = getNotebookActions({}, ctx);
    expect(archived.map((item) => item.id)).toEqual(["open", "export", "archive"]);
    expect(archived.find((item) => item.id === "archive")?.label).toBe("Unarchive");
    expect(getNotebookActions({}, { ...ctx, canManage: false }).map((item) => item.id)).toEqual(["open", "export"]);
    expect(getNotebookActions({}, { ...ctx, isArchived: false }).map((item) => item.id)).toEqual(["open", "export", "archive"]);
  });
  it("offers contributor editing and removal only when manageable", () => {
    const onEditUser = vi.fn();
    const onRemove = vi.fn();
    const ctx = { canManage: true, onEditUser, onRemove };
    const actions = getNotebookContributorActions({}, ctx);
    expect(actions.map((item) => item.id)).toEqual(["edit-user", "remove"]);
    actions.forEach((item) => item.onSelect?.());
    expect(onEditUser).toHaveBeenCalledOnce();
    expect(onRemove).toHaveBeenCalledOnce();
    expect(getNotebookContributorActions({}, { ...ctx, canManage: false })).toEqual([]);
  });
  it("restricts organization management actions and invokes the owner action", () => {
    const onDelete = vi.fn();
    const ctx = { canManage: false, onOpen: vi.fn(), onPeople: vi.fn(), onSettings: vi.fn(), onDelete };
    expect(getOrgActions({}, ctx).map((item) => item.id)).toEqual(["open", "people"]);
    const actions = getOrgActions({}, { ...ctx, canManage: true });
    expect(actions.map((item) => item.id)).toEqual(["open", "people", "settings", "sep", "delete"]);
    actions.find((item) => item.id === "delete")?.onSelect?.();
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("keeps archived entries read-only and labels compile visibility correctly", () => {
    const ctx = { canEdit: false, onOpen: vi.fn(), onToggleOmitFromCompile: vi.fn(), onTrash: vi.fn() };
    expect(getEntryActions({}, ctx).map((item) => item.id)).toEqual(["open"]);
    const actions = getEntryActions({}, { ...ctx, canEdit: true, omitFromCompile: true });
    expect(actions.find((item) => item.id === "omit-compile")?.label).toBe("Include in PDF");
    expect(actions.find((item) => item.id === "trash")?.danger).toBe(true);
  });

  it("prevents restore and permanent deletion while trash is read-only", () => {
    const ctx = { canManage: false, onRestore: vi.fn(), onDeleteForever: vi.fn() };
    expect(getTrashItemActions({}, ctx)).toEqual([]);
    const actions = getTrashItemActions({}, { ...ctx, canManage: true });
    actions[0].onSelect?.();
    actions[1].onSelect?.();
    expect(ctx.onRestore).toHaveBeenCalledOnce();
    expect(ctx.onDeleteForever).toHaveBeenCalledOnce();
    expect(actions[1].danger).toBe(true);
  });

  it("gives active and alumni members matching actions and protects the last owner", () => {
    const onRemove = vi.fn();
    const ctx = { canManage: true, isTargetLastOwner: true, isAlumni: false, onEdit: vi.fn(), onToggleAlumni: vi.fn(), onRemove };
    const active = getOrgMemberActions({}, ctx);
    const alumni = getOrgMemberActions({}, { ...ctx, isAlumni: true });
    expect(active.map((item) => item.id)).toEqual(alumni.map((item) => item.id));
    expect(active[1].label).toBe("Mark alumni");
    expect(alumni[1].label).toBe("Mark active");
    expect(active[2].disabled).toBe(true);
    active[2].onSelect?.();
    expect(onRemove).not.toHaveBeenCalled();
  });
});
