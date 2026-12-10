import * as Y from "yjs";
import { confirmOfflineEntry, offlineAccountGeneration, readOfflineEntry, saveOfflineEntry } from "./offlineEntryCache";

/** Attach only after identifying the account. Storage errors are reported to the editor. */
export async function openOfflineEntry(
  doc: Y.Doc,
  accountId: string,
  documentName: string,
  onError: (error: unknown) => void,
  onStatus?: (status: "saving" | "saved" | "confirmed" | "error") => void,
) {
  const generation = await offlineAccountGeneration(accountId);
  const cached = await readOfflineEntry(accountId, documentName);
  if (cached?.initialized) Y.applyUpdate(doc, cached.update, "offline-recovery");
  let initialized = Boolean(cached?.initialized);
  let stopped = false;
  let writes: Promise<void> = Promise.resolve();
  let lastWriteError: unknown;
  let revision = 0;
  const persist = (update: Uint8Array, pending: boolean) => {
    const entry = { accountId, documentName, update, initialized, pending };
    const currentRevision = ++revision;
    onStatus?.("saving");
    writes = writes.then(async () => {
      try {
        await saveOfflineEntry(entry, generation);
        lastWriteError = undefined;
        if (currentRevision === revision) onStatus?.("saved");
      } catch (error) {
        lastWriteError = error;
        if (currentRevision === revision) onStatus?.("error");
        onError(error);
      }
    });
  };
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (!stopped && initialized && origin !== "offline-recovery") persist(Y.encodeStateAsUpdate(doc), true);
  };
  doc.on("update", onUpdate);
  return {
    initialized,
    generation,
    markInitialized() {
      if (stopped) return;
      initialized = true;
      persist(Y.encodeStateAsUpdate(doc), false);
    },
    async flush() {
      await writes;
      if (lastWriteError) throw lastWriteError;
    },
    async confirm(snapshot: Uint8Array) {
      const confirmedRevision = revision;
      await writes;
      if (lastWriteError || stopped || revision !== confirmedRevision) return false;
      const confirmed = await confirmOfflineEntry(accountId, documentName, generation, snapshot);
      if (confirmed && revision === confirmedRevision && !stopped) onStatus?.("confirmed");
      return confirmed;
    },
    stop() {
      stopped = true;
      doc.off("update", onUpdate);
      return writes;
    },
  };
}
