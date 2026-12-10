import { showNotification } from "@/components/overlays/Notification";
import { cloudApi } from "@/lib/api/api";

type TrashItem = { id: string; title: string };

const pendingOpenEntries = new Set<string>();
const trashListeners = new Set<() => void>();

export function entryTrashKey(orgId: string, notebookId: string, entryId: string) {
  return JSON.stringify([orgId, notebookId, entryId]);
}
export function isEntryTrashPending(key: string) { return pendingOpenEntries.has(key); }
export function subscribeEntryTrash(listener: () => void) {
  trashListeners.add(listener);
  return () => { trashListeners.delete(listener); };
}
export function setEntryTrashPending(key: string, pending: boolean) {
  if (pending === pendingOpenEntries.has(key)) return;
  if (pending) pendingOpenEntries.add(key); else pendingOpenEntries.delete(key);
  trashListeners.forEach((listener) => listener());
}

/** Move items independently so Undo covers only those this action actually trashed. */
export async function trashItems(
  items: TrashItem[],
  move: (id: string) => Promise<{ ok: boolean; alreadyTrashed?: boolean }>,
  restore: (id: string) => Promise<unknown>,
  refresh: () => void,
  setError: (message: string) => void,
  options: { singular: string; plural: string; detail?: string },
): Promise<string[]> {
  const results = await Promise.allSettled(items.map(({ id }) => move(id)));
  const deleted = items.filter((_, index) => {
    const result = results[index];
    return result.status === "fulfilled" && !result.value.alreadyTrashed;
  });
  const failure = results.find((result) => result.status === "rejected");
  refresh();
  if (deleted.length) {
    const message = deleted.length === 1 ? `Moved “${deleted[0].title}” to Trash` : `Moved ${deleted.length} ${options.plural} to Trash`;
    showNotification(options.detail ? `${message}. ${options.detail}` : message, "success", { action: { label: "Undo", onClick: () => {
      void Promise.allSettled(deleted.map(({ id }) => restore(id))).then((restored) => {
        refresh();
        const failed = restored.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") setError(`Could not restore all items: ${String(failed.reason?.message || failed.reason)}`);
        else showNotification(deleted.length === 1 ? `${options.singular} restored` : `${options.plural} restored`, "success");
      });
    } } });
  }
  if (failure?.status === "rejected") setError(`Could not move all items to Trash: ${String(failure.reason?.message || failure.reason)}`);
  return deleted.map(({ id }) => id);
}

export async function trashEntries(orgId: string, notebookId: string, entries: TrashItem[], refresh: () => void, setError: (message: string) => void) {
  const openEntry = typeof window === "undefined" ? undefined : entries.find(({ id }) => window.location.pathname === `/org/${orgId}/notebook/${notebookId}/entry/${id}`);
  const key = openEntry && entryTrashKey(orgId, notebookId, openEntry.id);
  if (key) setEntryTrashPending(key, true);
  try {
    const deleted = await trashItems(entries, (id) => cloudApi.deleteEntry(orgId, notebookId, id), (id) => cloudApi.restoreEntry(orgId, notebookId, id), refresh, setError, { singular: "Entry", plural: "entries" });
    if (key && !deleted.includes(openEntry!.id)) setEntryTrashPending(key, false);
    return deleted;
  } catch (error) {
    if (key) setEntryTrashPending(key, false);
    throw error;
  }
}
