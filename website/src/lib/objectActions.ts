import type { MenuItem } from "@/components/ui";

/**
 * Generic action-menu builder contract for any domain object.
 * Both DropdownMenu (...) and ContextMenu (right-click) consume the returned MenuItem[].
 */
export type ObjectActionBuilder<TItem, TContext = undefined> = (
  item: TItem,
  ctx: TContext
) => MenuItem[];

export interface OrgActionContext {
  canManage: boolean;
  onOpen: () => void;
  onPeople: () => void;
  onSettings?: () => void;
  onRename?: () => void;
  onLeave?: () => void;
  onDelete?: () => void;
}

export const getOrgActions: ObjectActionBuilder<unknown, OrgActionContext> = (_org, ctx) => {
  const items: MenuItem[] = [
    { id: "open", label: "Open", onSelect: ctx.onOpen },
    { id: "people", label: "People", onSelect: ctx.onPeople },
  ];
  if (ctx.canManage && ctx.onSettings) items.push({ id: "settings", label: "Settings", onSelect: ctx.onSettings });
  if (ctx.canManage && ctx.onRename) items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  if (ctx.onLeave) items.push({ id: "leave", label: "Leave organization", danger: true, onSelect: ctx.onLeave });
  if (ctx.canManage && ctx.onDelete) {
    items.push({ id: "sep", separator: true });
    items.push({ id: "delete", label: "Delete", danger: true, onSelect: ctx.onDelete });
  }
  return items;
};

export interface OrgMemberActionContext {
  canManage: boolean;
  isTargetLastOwner: boolean;
  isAlumni: boolean;
  onEdit: () => void;
  onToggleAlumni: () => void;
  onRemove: () => void;
}

/**
 * Canonical action menu for org members (shared identically between active and alumni rows,
 * and between DropdownMenu and ContextMenu).
 */
export const getOrgMemberActions: ObjectActionBuilder<unknown, OrgMemberActionContext> = (
  _member,
  ctx
) => {
  if (!ctx.canManage) return [];
  return [
    {
      id: "edit",
      label: "Edit member",
      onSelect: ctx.onEdit,
    },
    {
      id: "toggle-alumni",
      label: ctx.isAlumni ? "Mark active" : "Mark alumni",
      onSelect: ctx.onToggleAlumni,
    },
    {
      id: "remove",
      label: ctx.isTargetLastOwner ? "Cannot remove last owner" : "Remove",
      danger: true,
      disabled: ctx.isTargetLastOwner,
      onSelect: () => {
        if (!ctx.isTargetLastOwner) ctx.onRemove();
      },
    },
  ];
};

export interface NotebookActionContext {
  canManage: boolean;
  isArchived?: boolean;
  onOpen?: () => void;
  onShare?: () => void;
  onSettings?: () => void;
  onRename?: () => void;
  onExport?: () => void;
  onImport?: () => void;
  onToggleArchive?: () => void;
  onDelete?: () => void;
}

/**
 * Canonical action menu for notebooks across Home, Org, and Sidebar surfaces.
 */
export const getNotebookActions: ObjectActionBuilder<unknown, NotebookActionContext> = (
  _notebook,
  ctx
) => {
  const items: MenuItem[] = [];
  if (ctx.onOpen) items.push({ id: "open", label: "Open", onSelect: ctx.onOpen });
  if (ctx.onShare) {
    items.push({ id: "share", label: "Share…", onSelect: ctx.onShare });
  }
  if (ctx.canManage && ctx.onSettings) {
    items.push({ id: "settings", label: "Settings", onSelect: ctx.onSettings });
  }
  if (ctx.canManage && ctx.onRename) {
    items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  }
  if (ctx.onExport) items.push({ id: "export", label: "Export ZIP", onSelect: ctx.onExport });
  if (ctx.canManage && !ctx.isArchived && ctx.onImport) items.push({ id: "import", label: "Import ZIP", onSelect: ctx.onImport });
  if (ctx.canManage && ctx.onToggleArchive) {
    items.push({
      id: "archive",
      label: ctx.isArchived ? "Unarchive" : "Archive",
      onSelect: ctx.onToggleArchive,
    });
  }
  if (ctx.canManage && ctx.onDelete) {
    items.push({ id: "sep", separator: true });
    items.push({
      id: "delete",
      label: "Delete",
      danger: true,
      onSelect: ctx.onDelete,
    });
  }
  return items;
};

export interface EntryActionContext {
  canEdit: boolean;
  isTemplate?: boolean;
  omitFromCompile?: boolean;
  onOpen?: () => void;
  onRename?: () => void;
  onToggleOmitFromCompile?: () => void;
  onToggleTemplate?: () => void;
  onEditTags?: () => void;
  onDuplicate?: () => void;
  onMove?: () => void;
  onExport?: () => void;
  onTrash?: () => void;
}

export const getEntryActions: ObjectActionBuilder<unknown, EntryActionContext> = (
  _entry,
  ctx
) => {
  const items: MenuItem[] = [];
  if (ctx.onOpen) items.push({ id: "open", label: "Open", onSelect: ctx.onOpen });
  if (ctx.canEdit && ctx.onRename) {
    items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  }
  if (ctx.canEdit && ctx.onToggleOmitFromCompile) {
    items.push({
      id: "omit-compile",
      label: ctx.omitFromCompile ? "Include in PDF" : "Hide from PDF",
      onSelect: ctx.onToggleOmitFromCompile,
    });
  }
  if (ctx.canEdit && ctx.onEditTags) {
    items.push({ id: "tags", label: "Edit tags", onSelect: ctx.onEditTags });
  }
  if (ctx.canEdit && ctx.onToggleTemplate) {
    items.push({
      id: "template",
      label: ctx.isTemplate ? "Unmark template" : "Mark as template",
      onSelect: ctx.onToggleTemplate,
    });
  }
  if (ctx.canEdit && ctx.onDuplicate) {
    items.push({ id: "duplicate", label: "Duplicate", onSelect: ctx.onDuplicate });
  }
  if (ctx.canEdit && ctx.onMove) {
    items.push({ id: "move", label: "Move to…", onSelect: ctx.onMove });
  }
  if (ctx.onExport) items.push({ id: "export", label: "Export ZIP…", onSelect: ctx.onExport });
  if (ctx.canEdit && ctx.onTrash) {
    items.push({ id: "sep", separator: true });
    items.push({ id: "trash", label: "Move to Trash", danger: true, onSelect: ctx.onTrash });
  }
  return items;
};

export interface InviteActionContext {
  canManage: boolean;
  onCopyLink?: () => void;
  onResend?: () => void;
  onRevoke?: () => void;
}

export const getInviteActions: ObjectActionBuilder<unknown, InviteActionContext> = (
  _invite,
  ctx
) => {
  const items: MenuItem[] = [];
  if (ctx.onCopyLink) {
    items.push({ id: "copy-link", label: "Copy invite link", onSelect: ctx.onCopyLink });
  }
  if (ctx.canManage && ctx.onResend) {
    items.push({ id: "resend", label: "Resend", onSelect: ctx.onResend });
  }
  if (ctx.canManage && ctx.onRevoke) {
    if (items.length > 0) items.push({ id: "sep", separator: true });
    items.push({ id: "revoke", label: "Revoke", danger: true, onSelect: ctx.onRevoke });
  }
  return items;
};

export interface NotebookContributorActionContext {
  canManage: boolean;
  onEditUser: () => void;
  onRemove: () => void;
}

export const getNotebookContributorActions: ObjectActionBuilder<
  unknown,
  NotebookContributorActionContext
> = (_contributor, ctx) => {
  if (!ctx.canManage) return [];
  return [
    { id: "edit-user", label: "Edit user", onSelect: ctx.onEditUser },
    { id: "remove", label: "Remove from notebook", danger: true, onSelect: ctx.onRemove },
  ];
};

export interface PublicationActionContext {
  onOpen?: () => void;
  onRename?: () => void;
  onCreateLink?: () => void;
  onTrash?: () => void;
}

/** Undefined means the displayed label is unchanged; null clears a custom label. */
export function changedPublicationLabel(stored: string | undefined, displayed: string, draft: string): string | null | undefined {
  const current = stored?.trim() || "";
  const next = draft.trim();
  if (next === current || (!current && next === displayed.trim())) return undefined;
  return next || null;
}

export const getPublicationActions: ObjectActionBuilder<unknown, PublicationActionContext> = (_publication, ctx) => {
  const items: MenuItem[] = [];
  if (ctx.onOpen) items.push({ id: "open", label: "Open", onSelect: ctx.onOpen });
  if (ctx.onRename) items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  if (ctx.onCreateLink) items.push({ id: "create-link", label: "Create share link…", onSelect: ctx.onCreateLink });
  if (ctx.onTrash) {
    if (items.length) items.push({ id: "sep", separator: true });
    items.push({ id: "trash", label: "Move to Trash", danger: true, onSelect: ctx.onTrash });
  }
  return items;
};

export interface TrashItemActionContext {
  canManage: boolean;
  onRestore: () => void;
  onDeleteForever?: () => void;
}

export const getTrashItemActions: ObjectActionBuilder<unknown, TrashItemActionContext> = (
  _item,
  ctx
) => {
  if (!ctx.canManage) return [];
  const items: MenuItem[] = [{ id: "restore", label: "Restore", onSelect: ctx.onRestore }];
  if (ctx.onDeleteForever) {
    items.push({
      id: "delete-forever",
      label: "Delete permanently",
      danger: true,
      onSelect: ctx.onDeleteForever,
    });
  }
  return items;
};

export interface RubricActionContext {
  canEdit: boolean;
  onRunJudge?: () => void;
  onEdit?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
}

export const getRubricActions: ObjectActionBuilder<unknown, RubricActionContext> = (
  _rubric,
  ctx
) => {
  const items: MenuItem[] = [];
  if (ctx.onRunJudge) items.push({ id: "run-judge", label: "Run judge", onSelect: ctx.onRunJudge });
  if (ctx.canEdit && ctx.onRename) items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  if (ctx.canEdit && ctx.onEdit) {
    items.push({ id: "edit", label: "Edit rubric", onSelect: ctx.onEdit });
  }
  if (ctx.canEdit && ctx.onDelete) {
    if (items.length > 0) items.push({ id: "sep", separator: true });
    items.push({ id: "delete", label: "Delete rubric", danger: true, onSelect: ctx.onDelete });
  }
  return items;
};

export interface GradeActionContext {
  canManage: boolean;
  onView: () => void;
  onRename?: () => void;
  onDelete?: () => void;
}

export const getGradeActions: ObjectActionBuilder<unknown, GradeActionContext> = (
  _grade,
  ctx
) => {
  const items: MenuItem[] = [{ id: "view", label: "View grade", onSelect: ctx.onView }];
  if (ctx.canManage && ctx.onRename) items.push({ id: "rename", label: "Rename", onSelect: ctx.onRename });
  if (ctx.canManage && ctx.onDelete) {
    items.push({ id: "sep", separator: true });
    items.push({ id: "delete", label: "Delete grade", danger: true, onSelect: ctx.onDelete });
  }
  return items;
};
