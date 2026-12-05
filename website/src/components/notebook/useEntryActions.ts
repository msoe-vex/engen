"use client";

import { useRouter } from "next/navigation";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { cloudApi } from "@/lib/api/api";
import { getEntryActions } from "@/lib/objectActions";
import { duplicateEntry } from "@/lib/notebook/duplicateEntry";

/** Common entry actions for the explorer, calendar, and editor. */
export function useEntryActions() {
  const router = useRouter();
  const { orgId, notebookId, entries, isArchived, refresh, setError, showConfirm, showPrompt, showMoveEntry } = useNotebookWorkspace();
  const basePath = `/org/${orgId}/notebook/${notebookId}`;

  return (id: string) => {
    const entry = entries[id];
    const title = entry?.title || "Untitled";
    const patch = (body: Record<string, unknown>) => {
      void cloudApi.patchEntry(orgId, notebookId, id, body).then(refresh).catch((err) => setError((err as Error).message));
    };
    return getEntryActions(entry, {
      canEdit: Boolean(entry) && !isArchived,
      isTemplate: Boolean(entry?.isTemplate),
      omitFromCompile: Boolean(entry?.hidden),
      onOpen: () => router.push(`${basePath}/entry/${id}`),
      onRename: () => showPrompt("Rename entry", title, (next) => patch({ title: next })),
      onToggleOmitFromCompile: entry?.isTemplate ? undefined : () => patch({ hidden: !entry?.hidden }),
      onToggleTemplate: () => patch({ isTemplate: !entry?.isTemplate }),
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
      onTrash: () => showConfirm("Move entry to Trash?", `Move “${title}” to Trash? You can restore it later.`, () => {
        void cloudApi.deleteEntry(orgId, notebookId, id).then(() => {
          refresh();
          if (window.location.pathname === `${basePath}/entry/${id}`) router.push(basePath);
        }).catch((err) => setError((err as Error).message));
      }, "danger"),
    });
  };
}
