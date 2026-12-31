"use client";

import { useRouter } from "next/navigation";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { cloudApi } from "@/lib/api/api";
import { getEntryActions } from "@/lib/objectActions";
import { duplicateEntry } from "@/lib/notebook/duplicateEntry";
import { trashEntries } from "@/lib/notebook/trashItems";

/** Common entry actions for the explorer, calendar, and editor. */
export function useEntryActions() {
  const router = useRouter();
  const { orgId, notebookId, entries, isArchived, refresh, setError, showPrompt, showMoveEntry, showExport } = useNotebookWorkspace();
  const basePath = `/org/${orgId}/notebook/${notebookId}`;

  return (id: string, options?: { omitOpen?: boolean }) => {
    const entry = entries[id];
    const title = entry?.title || "Untitled";
    const patch = (body: Record<string, unknown>) => {
      void cloudApi.patchEntry(orgId, notebookId, id, body).then(refresh).catch((err) => setError((err as Error).message));
    };
    return getEntryActions(entry, {
      canEdit: Boolean(entry) && !isArchived,
      isTemplate: Boolean(entry?.isTemplate),
      omitFromCompile: Boolean(entry?.hidden),
      onOpen: options?.omitOpen ? undefined : () => router.push(`${basePath}/entry/${id}`),
      onRename: () => showPrompt("Rename entry", title, (next) => patch({ title: next })),
      onToggleOmitFromCompile: entry?.isTemplate ? undefined : () => patch({ hidden: !entry?.hidden }),
      onToggleTemplate: () => patch({ isTemplate: !entry?.isTemplate }),
      onEditTags: () => showPrompt("Entry tags", (entry?.tags || []).map((tag) => tag.name).join(", "), (next) => {
        const tags = next.split(",").map((name) => name.trim()).filter(Boolean);
        patch({ tags });
      }, "Tags (comma-separated)", true),
      onDuplicate: () => {
        void (async () => {
          if (!entry) return;
          try {
            const createdId = await duplicateEntry(orgId, notebookId, id, entry, entries);
            refresh();
            router.push(`${basePath}/entry/${createdId}`);
          } catch (err) {
            setError((err as Error).message);
            refresh();
          }
        })();
      },
      onMove: () => showMoveEntry(id),
      onExport: entry && !entry.deletedAt ? () => showExport({ entryIds: [id], folderIds: [] }) : undefined,
      onTrash: () => {
        void trashEntries(orgId, notebookId, [{ id, title }], refresh, setError).then((deleted) => {
          if (deleted.includes(id) && window.location.pathname === `${basePath}/entry/${id}`) router.push(basePath);
        });
      },
    });
  };
}
