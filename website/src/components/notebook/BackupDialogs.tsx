"use client";

import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { saveAs } from "file-saver";
import toast from "react-hot-toast";
import { Folder } from "lucide-react";
import {
  MAX_BACKUP_BYTES,
  MAX_COMPILE_EXPORTS,
  formatByteSize,
  selectBackupEntries,
  type BackupConflictMode,
  type BackupExportOptions,
  type BackupImportOptions,
  type BackupImportResult,
  type BackupPreview,
  type BackupScope,
} from "@engineering-notebook/shared";
import { Alert, Button, Checkbox, Dialog, Select, Spinner } from "@/components/ui";
import { showNotification } from "@/components/overlays/Notification";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { cloudApi } from "@/lib/api/api";
import { formatCloudError } from "@/lib/api/errors";
import { countLabel, defaultPublications, importResultMessage, waitForBackupJob, type BackupSelection } from "@/lib/export/backup";

export type BackupControls = { openExport: (selection?: BackupSelection) => void; openImport: () => void };

const hint = "text-nb-caption text-nb-on-surface-variant";
const listBox = "flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-xl border border-nb-outline-variant/40 p-3";
const toggle = (ids: string[], id: string, on: boolean) => (on ? [...ids, id] : ids.filter((other) => other !== id));

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1 text-xs font-medium text-nb-on-surface-variant">{title}</legend>
      {description && <p className={hint}>{description}</p>}
      {children}
    </fieldset>
  );
}

function ExportDialog({ initial, onClose, onExport }: {
  initial?: BackupSelection;
  onClose: () => void;
  onExport: (options: BackupExportOptions) => void;
}) {
  const { folders, entries } = useNotebookWorkspace();
  const [scope, setScope] = useState<BackupScope>(initial ? "entries" : "full");
  const [selection, setSelection] = useState<BackupSelection>(initial ?? { entryIds: [], folderIds: [] });
  const [includePublications, setIncludePublications] = useState(true);
  const [includeSource, setIncludeSource] = useState(false);
  const chosen = selectBackupEntries(folders, entries, selection);
  const empty = scope === "entries" && !selection.entryIds.length && !selection.folderIds.length;

  const rows = (parentId: string | null, depth: number, inherited: boolean): ReactNode[] => {
    const inParent = (id?: string | null) => (id && folders[id] ? id : null) === parentId;
    const indent = { paddingLeft: depth * 20 };
    return [
      ...Object.entries(folders).filter(([, folder]) => inParent(folder.parentId)).sort((a, b) => a[1].order - b[1].order).flatMap(([id, folder]) => {
        const checked = inherited || selection.folderIds.includes(id);
        return [
          <div key={id} style={indent}>
            <Checkbox id={`export-folder-${id}`} checked={checked} disabled={inherited}
              onChange={(e) => setSelection({ ...selection, folderIds: toggle(selection.folderIds, id, e.target.checked) })}
              label={<span className="flex items-center gap-1.5 font-medium"><Folder size={14} aria-hidden />{folder.name}</span>} />
          </div>,
          ...rows(id, depth + 1, checked),
        ];
      }),
      ...Object.entries(entries).filter(([, entry]) => !entry.deletedAt && inParent(entry.folderId))
        .sort((a, b) => (a[1].explorerOrder ?? 0) - (b[1].explorerOrder ?? 0)).map(([id, entry]) => (
          <div key={id} style={indent}>
            <Checkbox id={`export-entry-${id}`} checked={inherited || selection.entryIds.includes(id)} disabled={inherited}
              onChange={(e) => setSelection({ ...selection, entryIds: toggle(selection.entryIds, id, e.target.checked) })}
              label={entry.title || "Untitled"} />
          </div>
        )),
    ];
  };

  return (
    <Dialog isOpen size="md" title="Export ZIP" onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={empty} onClick={() => onExport({ scope, ...selection, includePublications, includeSource })}>Export</Button>
    </>}>
      <div className="space-y-5">
        <div className="space-y-2">
          <Select label="What to export" value={scope} onChange={(e) => setScope(e.target.value as BackupScope)}>
            <option value="full">Full notebook</option>
            <option value="entries">Selected entries and folders</option>
            <option value="settings">Settings only</option>
          </Select>
          <p className={hint}>{{
            full: "All entries, images, contributors, folders, phases, and layout.",
            entries: "The entries you choose, with the images, folders, and phases they use.",
            settings: "Folders, phases, and layout, without any entries.",
          }[scope]}</p>
        </div>
        {scope === "entries" && (
          <Section title={`${countLabel(chosen.entryIds.size, "entry", "entries")} selected`}>
            <div className={listBox}>{rows(null, 0, false)}</div>
          </Section>
        )}
        {scope !== "settings" && (
          <Section title="Also include">
            <div className="flex flex-col items-start gap-2">
              {scope === "full" && <Checkbox label="Saved PDF versions" checked={includePublications} onChange={(e) => setIncludePublications(e.target.checked)} />}
              <Checkbox label="Generated source files for the PDF" checked={includeSource} onChange={(e) => setIncludeSource(e.target.checked)} />
            </div>
          </Section>
        )}
      </div>
    </Dialog>
  );
}

function ImportDialog({ preview, onClose, onImport }: {
  preview: BackupPreview;
  onClose: () => void;
  onImport: (options: BackupImportOptions) => void;
}) {
  const { notebookName } = useNotebookWorkspace();
  const [mode, setMode] = useState<BackupImportOptions["mode"]>("all");
  const [conflict, setConflict] = useState<BackupConflictMode>("copy");
  const [publicationIds, setPublicationIds] = useState(() => defaultPublications(preview));
  const { conflictCount, trashedConflictCount, freePublicationSlots } = preview;
  const contents = [
    preview.scope !== "settings" && countLabel(preview.entryCount, "entry", "entries"),
    preview.folderCount > 0 && countLabel(preview.folderCount, "folder"),
    preview.phaseCount > 0 && countLabel(preview.phaseCount, "phase"),
    preview.assetCount > 0 && countLabel(preview.assetCount, "image"),
    preview.memberCount > 0 && countLabel(preview.memberCount, "contributor"),
    preview.hasLayout && "layout",
    preview.publications.length > 0 && countLabel(preview.publications.length, "PDF"),
  ].filter(Boolean).join(" · ");
  const more = conflictCount - preview.conflictTitles.length;

  return (
    <Dialog isOpen size="md" title="Import ZIP" onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant={conflict === "replace" ? "danger" : "primary"} onClick={() => onImport({ mode, conflict, publicationIds })}>Import</Button>
    </>}>
      <div className="space-y-5">
        <div className="rounded-xl bg-nb-surface-low p-3">
          <p className="break-words text-nb-body font-semibold">{preview.name || "Untitled notebook"}</p>
          <p className={hint}>{preview.exportedAt ? `Exported ${new Date(preview.exportedAt).toLocaleString()}` : "Backup from an older version"}</p>
          <p className="mt-2 text-sm">{contents || "No content"}</p>
        </div>

        {preview.scope === "full" ? (
          <div className="space-y-2">
            <Select label="What to import" value={mode} onChange={(e) => setMode(e.target.value as BackupImportOptions["mode"])}>
              <option value="all">Everything</option>
              <option value="entries">Entries only</option>
            </Select>
            <p className={hint}>{mode === "all"
              ? `Replaces the name, title, and layout of “${notebookName}” and adds the backup’s contributors, folders, and phases.`
              : `Keeps the name, title, and layout of “${notebookName}”. Adds only the folders and phases these entries need.`}</p>
          </div>
        ) : (
          <p className={hint}>{preview.scope === "settings"
            ? "Adds these folders and phases and replaces this notebook’s layout."
            : "Adds these entries and keeps this notebook’s name, title, and layout."}</p>
        )}

        {conflictCount > 0 && (
          <Section title={`${countLabel(conflictCount, "entry is", "entries are")} already in this notebook`}
            description={`${preview.conflictTitles.join(", ")}${more > 0 ? `, and ${more} more` : ""}${trashedConflictCount ? ` (${trashedConflictCount} in Trash)` : ""}`}>
            <Select aria-label="What to do with existing entries" value={conflict} onChange={(e) => setConflict(e.target.value as BackupConflictMode)}>
              <option value="copy">Keep both</option>
              <option value="replace">Replace existing entries</option>
              <option value="skip">Skip them</option>
            </Select>
            {conflict === "replace" ? (
              <Alert variant="warning">
                The current content of these entries will be overwritten. This can’t be undone.
                {trashedConflictCount > 0 && " Entries in Trash will be restored."}
              </Alert>
            ) : (
              <p className={hint}>{conflict === "copy" ? "Imported copies get “(copy)” in their titles." : "Existing entries stay as they are."}</p>
            )}
          </Section>
        )}

        {preview.publications.length > 0 && (
          <Section title="Restore saved PDFs" description={freePublicationSlots
            ? `${publicationIds.length} selected. ${countLabel(freePublicationSlots, "slot")} free out of ${MAX_COMPILE_EXPORTS}.`
            : `All ${MAX_COMPILE_EXPORTS} version slots are full. Delete a version to restore PDFs.`}>
            <div className={listBox}>
              {preview.publications.map((item) => {
                const checked = publicationIds.includes(item.id);
                return (
                  <Checkbox key={item.id} id={`import-pdf-${item.id}`} checked={checked}
                    disabled={item.duplicate || (!checked && publicationIds.length >= freePublicationSlots)}
                    onChange={(e) => setPublicationIds(toggle(publicationIds, item.id, e.target.checked))}
                    label={<span className="min-w-0 break-words">
                      {item.label || new Date(item.createdAt).toLocaleString()}{" "}
                      <span className={hint}>{item.duplicate ? "Already in this notebook" : formatByteSize(item.byteSize)}</span>
                    </span>} />
                );
              })}
            </div>
          </Section>
        )}
      </div>
    </Dialog>
  );
}

/** Notebook ZIP export and import, run by the backup worker. */
export function BackupDialogs({ ref }: { ref: Ref<BackupControls> }) {
  const { orgId, notebookId, notebookName, refresh } = useNotebookWorkspace();
  const fileRef = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [exporting, setExporting] = useState<{ selection?: BackupSelection } | null>(null);
  const [importing, setImporting] = useState<{ jobId: string; preview: BackupPreview } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useImperativeHandle(ref, () => {
    const guard = (open: () => void) => {
      if (running.current) showNotification("Wait for the current import or export to finish.", "info");
      else open();
    };
    return {
      openExport: (selection) => guard(() => setExporting({ selection })),
      openImport: () => guard(() => fileRef.current?.click()),
    };
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("action") !== "export") return;
    url.searchParams.delete("action");
    window.history.replaceState(window.history.state, "", url);
    queueMicrotask(() => setExporting({}));
  }, []);

  async function run(message: string, work: (progress: (message: string) => void) => Promise<string | void>) {
    running.current = true;
    setBusy(message);
    const id = showNotification(message, "loading");
    const progress = (next: string) => {
      setBusy(next);
      showNotification(next, "loading", { id });
    };
    try {
      const done = await work(progress);
      if (done) showNotification(done, "success", { duration: 6000 });
    } catch (err) {
      showNotification(formatCloudError(err), "error", { duration: 8000 });
    } finally {
      toast.remove(id);
      setBusy(null);
      running.current = false;
    }
  }

  const startExport = (options: BackupExportOptions) => {
    setExporting(null);
    void run("Preparing export…", async (progress) => {
      const { jobId } = await cloudApi.startBackupExport(orgId, notebookId, options);
      await waitForBackupJob(orgId, notebookId, jobId, progress);
      progress("Downloading export…");
      const { url } = await cloudApi.getBackupExport(orgId, notebookId, jobId);
      const file = await fetch(url);
      if (!file.ok) throw new Error("The export could not be downloaded. Try again.");
      const suffix = options.scope === "full" ? "" : `-${options.scope}`;
      saveAs(await file.blob(), `${notebookName.replace(/\s+/g, "-").toLowerCase() || "notebook"}${suffix}.zip`);
      return "Export downloaded";
    });
  };

  const startPreview = (file: File) => {
    if (!file.size || file.size > MAX_BACKUP_BYTES) {
      showNotification("Choose a ZIP file up to 1 GiB.", "error");
      return;
    }
    void run("Uploading backup…", async (progress) => {
      const { jobId } = await cloudApi.startBackupImport(orgId, notebookId, file);
      progress("Checking backup…");
      setImporting({ jobId, preview: await waitForBackupJob<BackupPreview>(orgId, notebookId, jobId, progress) });
    });
  };

  const applyImport = (previewId: string, options: BackupImportOptions) => {
    setImporting(null);
    void run("Importing…", async (progress) => {
      const { jobId } = await cloudApi.applyBackupImport(orgId, notebookId, previewId, options);
      const result = await waitForBackupJob<BackupImportResult>(orgId, notebookId, jobId, progress);
      refresh();
      return importResultMessage(result);
    });
  };

  return (
    <>
      <input ref={fileRef} type="file" accept=".zip,application/zip" className="hidden" aria-label="Choose a ZIP to import"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) startPreview(file);
        }} />
      {exporting && <ExportDialog initial={exporting.selection} onClose={() => setExporting(null)} onExport={startExport} />}
      {importing && (
        <ImportDialog preview={importing.preview} onImport={(options) => applyImport(importing.jobId, options)}
          onClose={() => {
            setImporting(null);
            void cloudApi.discardBackupImport(orgId, notebookId, importing.jobId).catch(() => undefined);
          }} />
      )}
      {busy && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm" role="status" aria-live="polite" aria-busy="true">
          <div className="flex max-w-sm items-center gap-3 rounded-nb-2xl border border-nb-outline-variant/30 bg-nb-surface px-5 py-4 shadow-nb-2xl">
            <Spinner size={18} />
            <p className="text-sm text-nb-on-surface">{busy}</p>
          </div>
        </div>
      )}
    </>
  );
}
