import type { EntryMeta } from "@/components/notebook/notebook-types";
import { cloudApi } from "@/lib/api/api";
import { getLocalDateString } from "@/lib/utils";

export async function duplicateEntry(orgId: string, notebookId: string, id: string, entry: EntryMeta, entries: Record<string, EntryMeta>) {
  const content = await cloudApi.getEntryContent(orgId, notebookId, id);
  const date = getLocalDateString();
  const sameDay = Object.values(entries).filter((item) => !item.isTemplate && item.date === date);
  const created = await cloudApi.createEntry(orgId, notebookId, {
    title: `${entry.title || "Untitled"} (copy)`, folderId: entry.folderId, isTemplate: entry.isTemplate,
    date, phase: entry.phase, authors: entry.authors,
    order: sameDay.length ? Math.max(...sameDay.map((item) => item.order ?? 0)) + 1 : 0,
    explorerOrder: 0,
  });
  if (content != null) await cloudApi.putEntryContent(orgId, notebookId, created.id, content);
  return created.id;
}
