"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Copy,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCcw,
} from "lucide-react";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { NotebookSideRail } from "@/components/shell/NotebookSideRail";
import { SidebarTabs } from "@/components/shell/SidebarTabs";
import { InlineRenameInput } from "@/components/ui/InlineRenameInput";
import { CompilePageSkeleton } from "@/components/shell/notebookPageSkeletons";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import { Alert, Button, ContextMenu, DropdownMenu, Skeleton, TextField, type MenuItem } from "@/components/ui";
import { showNotification } from "@/components/overlays/Notification";
import { trashItems } from "@/lib/notebook/trashItems";
import { changedPublicationLabel, getPublicationActions } from "@/lib/objectActions";
import {
  cloudApi,
  type CompileExportSummary,
  type NotebookShareLinkSummary,
} from "@/lib/api/api";
import { readCompileTagFilter } from "@/lib/notebook/entryFilters";
import { subscribeNotebookEvents } from "@/lib/api/notebookEvents";
import { trackNotebookJobToast, dismissNotebookJobToast } from "@/hooks/useNotebookJobToasts";
import {
  COMPILE_SECTIONS,
  MAX_ENTRY_TAGS,
  MAX_TAG_NAME_LENGTH,
  DEFAULT_COMPILE_SETTINGS,
  MAX_COMPILE_EXPORTS,
  compileSettingsEqual,
  entryMatchesCompileFilter,
  parseCompileSettings,
  parseCompileTagFilter,
  type CompileSection,
  type CompileSettings,
} from "@engineering-notebook/shared";

const INVALID_TAG_FILTER = `Use up to ${MAX_ENTRY_TAGS} tags of ${MAX_TAG_NAME_LENGTH} characters each.`;

const SECTION_LABELS: Record<CompileSection, string> = {
  title: "Title page",
  members: "Members",
  phases: "Phase legend",
  toc: "Table of contents",
  entries: "Entries",
};

const LatexPreview = dynamic(() => import("@/components/editor/LatexPreview"), {
  ssr: false,
  loading: () => <Skeleton className="h-full min-h-0 w-full" />,
});

function formatExportLabel(exp: CompileExportSummary) {
  if (exp.label?.trim()) return exp.label.trim();
  if (exp.createdAt) {
    try {
      return new Date(exp.createdAt).toLocaleString();
    } catch {
      return exp.createdAt;
    }
  }
  return exp.id.slice(0, 8);
}

type RailTab = "setup" | "versions" | "share";

export function CloudNotebookCompiler() {
  const {
    orgId,
    notebookId,
    notebookSummary,
    refresh,
    setError,
    setNotebookSummary,
    isArchived,
    canManage,
    showPrompt,
    entries,
  } = useNotebookWorkspace();
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfProbeDone, setPdfProbeDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [log, setLog] = useState<string | null>(null);
  const [exportsList, setExportsList] = useState<CompileExportSummary[]>([]);
  const [shareLinks, setShareLinks] = useState<NotebookShareLinkSummary[]>([]);
  const [selectedExportId, setSelectedExportId] = useState<string>("latest");
  const [latestExportId, setLatestExportId] = useState<string | null>(null);
  const [orgSlug, setOrgSlug] = useState<string | null>(null);
  const [railTab, setRailTab] = useState<RailTab>("setup");
  const [includeTags, setIncludeTags] = useState("");
  const [excludeTags, setExcludeTags] = useState("");
  const [settings, setSettings] = useState<CompileSettings>(DEFAULT_COMPILE_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<CompileSettings>(DEFAULT_COMPILE_SETTINGS);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [publishBusy, setPublishBusy] = useState(false);
  const [revokeLinkId, setRevokeLinkId] = useState<string | null>(null);
  const [confirmEmptyCompile, setConfirmEmptyCompile] = useState(false);
  const emptyCompileResolve = useRef<((ok: boolean) => void) | null>(null);
  const [renamingExportId, setRenamingExportId] = useState<string | null>(null);
  const [renamingLinkId, setRenamingLinkId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [ctx, setCtx] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const savingLabelsRef = useRef(new Set<string>());
  const [newLinkName, setNewLinkName] = useState("");
  const [newLinkExportId, setNewLinkExportId] = useState("");
  const [newLinkVisibility, setNewLinkVisibility] = useState<"unlisted" | "public">("unlisted");
  const [showCreateLink, setShowCreateLink] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const jobIdRef = useRef<string | null>(null);

  const loadExports = useCallback(
    async (preferId?: string) => {
      try {
        const res = await cloudApi.listCompileExports(orgId, notebookId);
        setExportsList(res.exports || []);
        setLatestExportId(res.latestExportId || null);
        const list = res.exports || [];
        const prefer =
          (preferId && preferId !== "latest" && list.some((e) => e.id === preferId) && preferId) ||
          res.latestExportId ||
          list.find((e) => !e.imported)?.id ||
          "latest";
        setSelectedExportId(prefer);
        return prefer;
      } catch {
        setExportsList([]);
        return "latest";
      }
    },
    [orgId, notebookId]
  );

  const loadShareLinks = useCallback(async () => {
    try {
      const res = await cloudApi.listShareLinks(orgId, notebookId);
      setShareLinks(res.links || []);
    } catch {
      setShareLinks([]);
    }
  }, [orgId, notebookId]);

  const loadPdf = useCallback(
    async (exportId: string) => {
      try {
        const blob = await cloudApi.downloadExportPdfBlob(orgId, notebookId, exportId);
        const objectUrl = URL.createObjectURL(blob);
        setPdfUrl((prev) => {
          if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev);
          return objectUrl;
        });
      } catch {
        setPdfUrl(null);
      }
    },
    [orgId, notebookId]
  );

  useEffect(() => {
    void cloudApi
      .getOrg(orgId)
      .then((o) => setOrgSlug(o.slug || null))
      .catch(() => setOrgSlug(null));
    void cloudApi.getCompileSettings(orgId, notebookId).then((res) => {
      const next = parseCompileSettings(res.settings);
      setSettings(next);
      setSavedSettings(next);
    }).catch(() => undefined);
  }, [orgId, notebookId]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setPdfProbeDone(false);
    });
    void (async () => {
      const id = await loadExports();
      if (cancelled) return;
      await Promise.all([loadPdf(id), loadShareLinks()]);
      if (!cancelled) setPdfProbeDone(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId, notebookId, loadExports, loadPdf, loadShareLinks]);

  useEffect(() => {
    const ac = new AbortController();
    subscribeNotebookEvents(orgId, notebookId, (event) => {
      if (event.type === "job.done" && event.jobType === "backup.import" && event.result?.added !== undefined) {
        void loadExports();
        void cloudApi.getCompileSettings(orgId, notebookId).then((res) => {
          const next = parseCompileSettings(res.settings);
          setSettings(next);
          setSavedSettings(next);
        }).catch(() => undefined);
      }
    }, ac.signal);
    return () => ac.abort();
  }, [orgId, notebookId, loadExports]);

  useEffect(() => {
    if (!pdfProbeDone) return;
    const timer = setTimeout(() => {
      void loadPdf(selectedExportId);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedExportId, pdfProbeDone, loadPdf]);

  useEffect(() => {
    if (!newLinkExportId && (latestExportId || exportsList[0]?.id)) {
      queueMicrotask(() => {
        setNewLinkExportId(latestExportId || exportsList[0]?.id || "");
      });
    }
  }, [latestExportId, exportsList, newLinkExportId]);

  if (!pdfProbeDone) {
    return <CompilePageSkeleton />;
  }

  const currentFilter = readCompileTagFilter(includeTags, excludeTags);
  const previewIsStale = Boolean(
    pdfUrl &&
    notebookSummary?.lastPreviewSettings &&
    (
      !compileSettingsEqual(savedSettings, parseCompileSettings(notebookSummary.lastPreviewSettings)) ||
      JSON.stringify(parseCompileTagFilter(notebookSummary.lastPreviewFilter)) !== JSON.stringify(currentFilter)
    )
  );

  async function runServerCompile(jobId: string) {
    jobIdRef.current = jobId;
    setStatus("Queued…");
    setProgress(5);

    await new Promise<void>((resolve, reject) => {
      const ac = new AbortController();
      const timeout = setTimeout(
        () => {
          ac.abort();
          reject(new Error("Compile timed out (10 minutes)."));
        },
        10 * 60 * 1000
      );

      subscribeNotebookEvents(
        orgId,
        notebookId,
        (event) => {
          if (event.type === "job.progress") {
            if (event.jobType && event.jobType !== "compile") return;
            if (jobIdRef.current && event.jobId !== jobIdRef.current) return;
            const line = (event.status || event.detail || "Working…").trim();
            setStatus(line);
            setProgress(event.progress ?? 0);
            return;
          }
          if (event.type === "job.done") {
            if (event.jobType && event.jobType !== "compile") return;
            if (jobIdRef.current && event.jobId !== jobIdRef.current) return;
            clearTimeout(timeout);
            ac.abort();
            const exportId = event.result?.exportId
              ? String(event.result.exportId)
              : undefined;
            if (notebookSummary && exportId && exportId !== "latest") {
              setNotebookSummary({
                ...notebookSummary,
                latestExportId: exportId,
              });
            }
            setSelectedExportId(exportId || "latest");
            void loadExports(exportId || "latest").then(() => {
              void loadPdf(exportId || "latest");
              refresh();
            });
            resolve();
            return;
          }
          if (event.type === "job.failed") {
            if (event.jobType && event.jobType !== "compile") return;
            if (jobIdRef.current && event.jobId !== jobIdRef.current) return;
            clearTimeout(timeout);
            ac.abort();
            reject(new Error(event.error || "Compile failed"));
          }
        },
        ac.signal
      );
    });
  }

  async function runCompile() {
    if (busy || isArchived) return;
    setBusy(true);
    setLog(null);
    setStatus("Starting…");
    setProgress(0);
    setError(null);
    jobIdRef.current = null;
    let toastStarted = false;
    try {
      const filter = currentFilter;
      if (!filter) throw new Error(INVALID_TAG_FILTER);
      let enqueued;
      try {
        enqueued = await cloudApi.startCompile(orgId, notebookId, { filter });
      } catch (err) {
        if ((err as { code?: string }).code === "no_matching_entries") {
          const proceed = await new Promise<boolean>((resolve) => {
            emptyCompileResolve.current = resolve;
            setConfirmEmptyCompile(true);
          });
          if (!proceed) return;
          enqueued = await cloudApi.startCompile(orgId, notebookId, { filter, confirmEmpty: true });
        } else {
          throw err;
        }
      }
      trackNotebookJobToast({
        jobId: enqueued.jobId,
        label: "Compiling notebook…",
        successLabel: "Compile finished",
        kind: "compile",
      });
      toastStarted = true;
      await runServerCompile(enqueued.jobId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const displayMessage =
        process.env.NODE_ENV === "development" &&
        /compile_service_unavailable|503|not configured/i.test(message)
          ? "PDF compilation is unavailable. Please try again later."
          : message;
      if (toastStarted) {
        dismissNotebookJobToast({ kind: "compile", error: displayMessage });
      } else {
        setError(displayMessage);
      }
      setLog(message);
    } finally {
      setBusy(false);
      setStatus("");
      setProgress(0);
      jobIdRef.current = null;
    }
  }

  async function handleSaveVersion() {
    if (savingVersion || isArchived) return;
    if (exportsList.length >= MAX_COMPILE_EXPORTS) {
      showNotification(
        `Version limit reached (${MAX_COMPILE_EXPORTS}). Delete an older version to save a new one.`,
        "error"
      );
      return;
    }
    const defaultLabel = new Date().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    showPrompt("Save version label (optional)", defaultLabel, (label) => {
      setSavingVersion(true);
      const chosen = label?.trim() || defaultLabel;
      void cloudApi
        .saveCompileExport(orgId, notebookId, { label: chosen })
        .then(async (res) => {
          showNotification("Saved version created", "success");
          setRailTab("versions");
          setSelectedExportId(res.export.id);
          await loadExports(res.export.id);
          await loadPdf(res.export.id);
          refresh();
        })
        .catch((err) => {
          showNotification((err as Error).message, "error");
        })
        .finally(() => {
          setSavingVersion(false);
        });
    });
  }

  async function saveExportLabel(exportId: string, label: string) {
    if (!canManage || isArchived || savingLabelsRef.current.has(exportId)) return;
    const existing = exportsList.find((item) => item.id === exportId);
    if (!existing) return;
    const nextLabel = changedPublicationLabel(existing.label, formatExportLabel(existing), label);
    if (nextLabel === undefined) {
      setRenamingExportId(null);
      return;
    }
    if (publishBusy) return;
    savingLabelsRef.current.add(exportId);
    setPublishBusy(true);
    try {
      const updated = await cloudApi.patchCompileExport(orgId, notebookId, exportId, {
        label: nextLabel,
      });
      setExportsList((prev) =>
        prev.map((e) => (e.id === exportId ? { ...e, label: updated.label } : e))
      );
      setRenamingExportId(null);
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      savingLabelsRef.current.delete(exportId);
      setPublishBusy(false);
    }
  }

  async function createLink() {
    if (!canManage || publishBusy || isArchived) return;
    const exportId = newLinkExportId || latestExportId || exportsList[0]?.id;
    if (!exportId) {
      showNotification("Compile a version first", "error");
      return;
    }
    if (!orgSlug) {
      showNotification("Set an org slug in settings first", "error");
      return;
    }
    setPublishBusy(true);
    try {
      await cloudApi.createShareLink(orgId, notebookId, {
        name: newLinkName.trim() || "Share link",
        exportId,
        visibility: newLinkVisibility,
      });
      setNewLinkName("");
      setNewLinkVisibility("unlisted");
      setShowCreateLink(false);
      await loadShareLinks();
      showNotification("Share link created", "success");
      refresh();
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setPublishBusy(false);
    }
  }

  async function rebindLink(
    linkId: string,
    patch: { name?: string; exportId?: string; visibility?: "unlisted" | "public" }
  ) {
    if (!canManage || publishBusy || isArchived) return;
    setPublishBusy(true);
    try {
      await cloudApi.patchShareLink(orgId, notebookId, linkId, patch);
      await loadShareLinks();
      if (!patch.name) showNotification("Link updated", "success");
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setPublishBusy(false);
    }
  }

  async function confirmRevokeLink() {
    const linkId = revokeLinkId;
    if (!linkId || !canManage || publishBusy) return;
    setRevokeLinkId(null);
    setPublishBusy(true);
    try {
      await cloudApi.revokeShareLink(orgId, notebookId, linkId);
      await loadShareLinks();
      showNotification("Share link revoked", "success");
      refresh();
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setPublishBusy(false);
    }
  }

  async function trashVersion(version: CompileExportSummary) {
    if (!canManage || publishBusy || isArchived) return;
    setPublishBusy(true);
    const refreshVersions = () => {
      void (async () => {
        const next = await loadExports();
        await Promise.all([loadPdf(next), loadShareLinks()]);
        refresh();
      })().catch((err) => setError((err as Error).message));
    };
    try {
      await trashItems([{ id: version.id, title: formatExportLabel(version) }], async (id) => {
        const result = await cloudApi.deleteCompileExport(orgId, notebookId, id);
        setLatestExportId(result.latestExportId);
        if (notebookSummary) setNotebookSummary({
          ...notebookSummary,
          publicAccess: result.publicAccess === "public" ? "unlisted" : result.publicAccess,
          publicExportId: result.publicExportId || undefined,
          latestExportId: result.latestExportId || undefined,
        });
        return result;
      }, (id) => cloudApi.restoreCompileExport(orgId, notebookId, id), refreshVersions, setError,
      { singular: "Version", plural: "versions", detail: "Undo restores the PDF only; any share-link changes remain." });
    } finally {
      setPublishBusy(false);
    }
  }

  function sharePath(key: string) {
    return orgSlug ? `/o/${orgSlug}/n/${key}` : null;
  }

  function publicationActions(exp: CompileExportSummary): MenuItem[] {
    const manageable = Boolean(canManage && !isArchived && !publishBusy);
    return getPublicationActions(exp, {
      onOpen: selectedExportId === exp.id ? undefined : () => { setSelectedExportId(exp.id); void loadPdf(exp.id); },
      onRename: manageable ? () => { setRenamingExportId(exp.id); setRenameValue(exp.label || formatExportLabel(exp)); } : undefined,
      onCreateLink: manageable ? () => { setNewLinkExportId(exp.id); setShowCreateLink(true); setRailTab("share"); } : undefined,
      onTrash: manageable ? () => void trashVersion(exp) : undefined,
    });
  }

  const atVersionLimit = exportsList.length >= MAX_COMPILE_EXPORTS;
  const latestCreatedAt =
    exportsList.find((e) => e.id === latestExportId)?.createdAt || exportsList.find((e) => !e.imported)?.createdAt;
  const exportLabelById = Object.fromEntries(
    exportsList.map((e) => [e.id, formatExportLabel(e)])
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-nb-surface">
      <h1 className="sr-only">Compile</h1>

      {busy && (
        <div className="shrink-0 border-b border-nb-outline-variant/20 bg-nb-surface-low px-4 py-2">
          <div className="mb-1.5 flex justify-between text-nb-caption font-semibold text-nb-on-surface-variant">
            <span className="truncate pr-3">{status || "Working…"}</span>
            <span className="shrink-0">{progress}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-nb-surface">
            <div
              className="h-full bg-nb-primary transition-all"
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
        </div>
      )}

      {log && (
        <div className="shrink-0 border-b border-nb-outline-variant/20 px-3 py-2 md:px-4">
          <Alert variant="error">
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap text-nb-caption">{log}</pre>
          </Alert>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <NotebookSideRail
          storageKey={`ene:rail:${notebookId}:compile`}
          maxWidthPx={520}
          mobileMaxHeightClassName="max-h-[70vh]"
          title={
            <SidebarTabs
              tabs={[{ id: "setup", label: "Setup" }, { id: "versions", label: "Versions", count: exportsList.length }, { id: "share", label: "Share", count: shareLinks.length }]}
              value={railTab}
              onChange={(tab) => {
                setRailTab(tab);
                if (tab === "setup") {
                  setSelectedExportId("latest");
                  void loadPdf("latest");
                } else if (tab === "versions" && exportsList.length && selectedExportId === "latest") {
                  const target = latestExportId || exportsList[0].id;
                  setSelectedExportId(target);
                  void loadPdf(target);
                }
              }}
            />
          }
          expandLabel="Expand panel"
          collapseLabel="Collapse panel"
        >
          {railTab === "setup" && (
            <div className="space-y-2.5 p-2">
              <div className="rounded-nb-lg border border-nb-outline-variant/30 bg-nb-surface p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-nb-on-surface">Content</span>
                </div>
                <label className="block text-[11px] text-nb-on-surface-variant">
                  Include tags
                  <input value={includeTags} onChange={(e) => setIncludeTags(e.target.value)} placeholder="Any tag" className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs" />
                </label>
                <label className="block text-[11px] text-nb-on-surface-variant">
                  Exclude tags
                  <input value={excludeTags} onChange={(e) => setExcludeTags(e.target.value)} placeholder="None" className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs" />
                </label>
                <p role="status" className="text-[11px] text-nb-on-surface-variant">
                  {(() => {
                    if (!currentFilter) return INVALID_TAG_FILTER;
                    const count = Object.values(entries).filter((entry) => entryMatchesCompileFilter(entry, currentFilter)).length;
                    return count ? `${count} matching ${count === 1 ? "entry" : "entries"}` : "No matching entries";
                  })()}
                </p>
              </div>
              <div className="rounded-nb-lg border border-nb-outline-variant/30 bg-nb-surface p-2.5 space-y-2">
                <span className="text-xs font-semibold text-nb-on-surface">Layout</span>
                <label className="block text-[11px]">Page size
                  <select aria-label="Page size" value={settings.pageSize} disabled={isArchived} onChange={(e) => setSettings((s) => ({ ...s, pageSize: e.target.value as CompileSettings["pageSize"] }))} className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs">
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                  </select>
                </label>
                <label className="block text-[11px]">Margins
                  <select aria-label="Margins" value={settings.margin} disabled={isArchived} onChange={(e) => setSettings((s) => ({ ...s, margin: e.target.value as CompileSettings["margin"] }))} className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs">
                    <option value="narrow">Narrow</option>
                    <option value="normal">Normal</option>
                    <option value="wide">Wide</option>
                  </select>
                </label>
                <label className="block text-[11px]">Font size
                  <select aria-label="Font size" value={settings.fontSize} disabled={isArchived} onChange={(e) => setSettings((s) => ({ ...s, fontSize: Number(e.target.value) as CompileSettings["fontSize"] }))} className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs">
                    <option value={11}>11 pt</option>
                    <option value={12}>12 pt</option>
                  </select>
                </label>
                <label className="block text-[11px]">Accent color
                  <input type="color" value={`#${settings.accentColor}`} disabled={isArchived} onChange={(e) => setSettings((s) => ({ ...s, accentColor: e.target.value.replace("#", "").toUpperCase() }))} className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-1" />
                </label>
                <label className="block text-[11px]">Table style
                  <select aria-label="Table style" value={settings.tableStyle} disabled={isArchived} onChange={(e) => setSettings((s) => ({ ...s, tableStyle: e.target.value as CompileSettings["tableStyle"] }))} className="mt-1 h-8 w-full rounded-md border border-nb-outline-variant/30 bg-nb-surface px-2 text-xs">
                    <option value="lined">Lined</option>
                    <option value="plain">Plain</option>
                  </select>
                </label>
                <div className="space-y-1">
                  {[...settings.sections, ...COMPILE_SECTIONS.filter((item) => !settings.sections.includes(item))].map((section) => {
                    const index = settings.sections.indexOf(section);
                    const enabled = index >= 0;
                    return (
                      <div key={section} className="flex items-center justify-between gap-1 text-[11px]">
                        <label className="inline-flex items-center gap-1">
                          <input type="checkbox" checked={enabled} disabled={section === "entries" || isArchived || (section === "phases" && !Object.keys(notebookSummary?.phases || {}).length)} onChange={(e) => setSettings((s) => ({
                            ...s,
                            sections: e.target.checked ? [...s.sections, section] : s.sections.filter((item) => item !== section),
                          }))} />
                          {SECTION_LABELS[section]}
                        </label>
                        <span className="inline-flex gap-1">
                          <button type="button" className="h-6 w-6 rounded disabled:opacity-30" aria-label={`Move ${SECTION_LABELS[section]} up`} disabled={!enabled || index === 0 || isArchived} onClick={() => setSettings((s) => {
                            const next = [...s.sections];
                            [next[index - 1], next[index]] = [next[index], next[index - 1]];
                            return { ...s, sections: next };
                          })}>↑</button>
                          <button type="button" className="h-6 w-6 rounded disabled:opacity-30" aria-label={`Move ${SECTION_LABELS[section]} down`} disabled={!enabled || index === settings.sections.length - 1 || isArchived} onClick={() => setSettings((s) => {
                            const next = [...s.sections];
                            [next[index + 1], next[index]] = [next[index], next[index + 1]];
                            return { ...s, sections: next };
                          })}>↓</button>
                        </span>
                      </div>
                    );
                  })}
                </div>
                <Button size="sm" variant="ghost" className="w-full" disabled={isArchived} onClick={() => setSettings(DEFAULT_COMPILE_SETTINGS)}>Restore defaults</Button>
                <Button size="sm" variant="secondary" className="w-full" disabled={isArchived} onClick={() => {
                  void cloudApi.saveCompileSettings(orgId, notebookId, settings).then((res) => {
                    const next = parseCompileSettings(res.settings);
                    setSettings(next); setSavedSettings(next); setSettingsError(null);
                  }).catch((err) => setSettingsError((err as Error).message));
                }}>Save layout</Button>
                {settingsError && <p role="alert" className="text-[11px] text-red-600">{settingsError}</p>}
                {!compileSettingsEqual(settings, savedSettings) && <p className="text-[11px] text-nb-on-surface-variant">Save layout, then compile to preview it.</p>}
              </div>
              <div className="rounded-nb-lg border border-nb-outline-variant/30 bg-nb-surface p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-nb-on-surface">Working Draft</span>
                  <span className="inline-flex items-center rounded-full bg-nb-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-nb-primary">
                    Live
                  </span>
                </div>
                <p className="text-[11px] text-nb-on-surface-variant leading-snug">
                  Compile and preview your notebook without consuming version slots.
                </p>
                <div className="flex flex-col gap-1.5 pt-0.5">
                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full justify-center text-xs h-8"
                    disabled={busy || isArchived}
                    onClick={() => void runCompile()}
                  >
                    {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                    {busy ? "Compiling…" : "Compile preview"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full justify-center text-xs h-8"
                    disabled={!pdfUrl || savingVersion || isArchived || atVersionLimit}
                    title={
                      atVersionLimit
                        ? `Version limit reached (${MAX_COMPILE_EXPORTS}). Delete an older version to save.`
                        : !pdfUrl
                          ? "Compile a preview first before saving a version"
                          : "Save current compile as a permanent version"
                    }
                    onClick={() => void handleSaveVersion()}
                  >
                    {savingVersion ? <Loader2 size={13} className="animate-spin" /> : null}
                    Save as version
                  </Button>
                </div>
              </div>

              {pdfUrl && (
                <div className="rounded-nb-lg border border-nb-outline-variant/20 bg-nb-surface/40 p-2 text-[11px] text-nb-on-surface-variant space-y-0.5">
                  <div className="font-semibold text-nb-on-surface text-[11px]">Preview Status</div>
                  {previewIsStale ? (
                    <div>Layout or filters changed. Compile to update the preview.</div>
                  ) : (
                    <div>Showing latest compiled draft.</div>
                  )}
                </div>
              )}
            </div>
          )}

          {railTab === "versions" && (
            <div className="p-1.5 space-y-1.5">
              <div className="flex items-center justify-between px-2 py-0.5 text-[10px] text-nb-on-surface-variant font-medium">
                <span>Permanent snapshots</span>
                <span className={atVersionLimit ? "font-semibold text-amber-700 dark:text-amber-400" : ""}>
                  {exportsList.length} / {MAX_COMPILE_EXPORTS}
                </span>
              </div>
              {atVersionLimit && (
                <div className="rounded-nb-md border border-amber-600/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-800 dark:text-amber-300">
                  Limit reached ({MAX_COMPILE_EXPORTS}). Delete an older version to save new snapshots.
                </div>
              )}
              {exportsList.length === 0 ? (
                <div className="px-2 py-4 text-center text-[11px] text-nb-on-surface-variant">
                  <p>No saved versions yet.</p>
                  <p className="mt-1 text-[10px] text-nb-on-surface-variant/70">
                    Compile a preview on Setup, then save it as a version.
                  </p>
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {exportsList.map((exp) => {
                    const active = selectedExportId === exp.id;
                    const isLatest = latestExportId === exp.id;
                    const renaming = renamingExportId === exp.id;
                    const actions = publicationActions(exp);
                    return (
                      <li key={exp.id} className="group flex items-center gap-0.5" onContextMenu={(event) => {
                        if (renaming || !actions.length) return;
                        event.preventDefault();
                        setCtx({ x: event.clientX, y: event.clientY, items: actions });
                      }}>
                        {renaming ? (
                          <InlineRenameInput
                            initialValue={renameValue}
                            ariaLabel="Rename publication"
                            onCommit={(value) => void saveExportLabel(exp.id, value)}
                            onCancel={() => setRenamingExportId(null)}
                          />
                        ) : (
                          <button
                            type="button"
                            className={`relative flex min-h-11 min-w-0 flex-1 items-center gap-1.5 py-1 md:h-[28px] md:min-h-0 rounded-nb px-2 text-left text-xs transition-colors select-none ${
                              active
                                ? "bg-nb-primary/15 font-medium text-nb-primary"
                                : "text-nb-on-surface hover:bg-nb-surface/80"
                            }`}
                            onClick={() => {
                              setSelectedExportId(exp.id);
                              void loadPdf(exp.id);
                            }}
                            onDoubleClick={() => { if (canManage && !isArchived && !publishBusy) { setRenamingExportId(exp.id); setRenameValue(exp.label || formatExportLabel(exp)); } }}
                          >
                            <span className="min-w-0 flex-1 break-words text-xs leading-4 md:truncate md:leading-none">
                              {formatExportLabel(exp)}
                            </span>
                            {(isLatest || exp.imported) && (
                              <span
                                className={`shrink-0 text-[9px] font-semibold leading-none ${
                                  active ? "text-nb-primary/80" : "text-nb-on-surface-variant/70"
                                }`}
                              >
                                {isLatest ? "Latest" : "Imported"}
                              </span>
                            )}
                          </button>
                        )}
                        {!renaming && actions.length > 0 && <DropdownMenu ariaLabel={`Actions for ${formatExportLabel(exp)}`} items={actions} />}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {railTab === "share" && (
            <div className="space-y-2 p-1.5">
              {!orgSlug && (
                <Alert variant="warning">Set an org slug in organization settings first.</Alert>
              )}
              {shareLinks.length === 0 && !showCreateLink && (
                <div className="rounded-xl border border-dashed border-nb-outline-variant/40 p-4 text-center">
                  <p className="text-xs font-medium text-nb-on-surface">No share links created</p>
                  <p className="mt-1 text-[11px] text-nb-on-surface-variant">
                    Create a link to generate a direct or public PDF link for visitors and judges.
                  </p>
                </div>
              )}
              <ul className="space-y-3">
                {shareLinks.map((link) => {
                  const path = sharePath(link.key);
                  const isPublic = link.visibility === "public";
                  return (
                    <li
                      key={link.id}
                      className="rounded-xl border border-nb-outline-variant/30 bg-nb-surface shadow-xs transition-shadow hover:shadow-sm"
                    >
                      <div className="border-b border-nb-outline-variant/20 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-block h-2 w-2 rounded-full ${
                                  isPublic ? "bg-emerald-500" : "bg-sky-500"
                                }`}
                              />
                              {renamingLinkId === link.id ? (
                                <InlineRenameInput initialValue={link.name} ariaLabel="Rename share link" onCancel={() => setRenamingLinkId(null)} onCommit={(value) => { setRenamingLinkId(null); if (value !== link.name) void rebindLink(link.id, { name: value }); }} />
                              ) : <p className="break-words md:truncate text-sm font-semibold text-nb-on-surface" onDoubleClick={() => { if (canManage && !isArchived && !publishBusy) setRenamingLinkId(link.id); }}>{link.name}</p>}
                            </div>
                            <p className="mt-1 break-words md:truncate text-xs text-nb-on-surface-variant">
                              Serving:{" "}
                              <span className="font-medium text-nb-on-surface">
                                {exportLabelById[link.exportId] || link.exportId.slice(0, 8)}
                              </span>
                            </p>
                          </div>
                          {canManage && !isArchived && (
                            <DropdownMenu ariaLabel={`Actions for ${link.name}`} items={[
                              { id: "rename", label: "Rename", disabled: publishBusy, onSelect: () => setRenamingLinkId(link.id) },
                              { id: "revoke", label: "Revoke link", danger: true, disabled: publishBusy, onSelect: () => setRevokeLinkId(link.id) },
                            ]} />
                          )}
                        </div>
                      </div>

                      <div className="space-y-2.5 p-3">
                        {canManage && !isArchived && exportsList.length > 0 && (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                                Target Version
                              </label>
                              <select aria-label="Target Version"
                                className="h-8 w-full rounded-lg border border-nb-outline-variant/30 bg-nb-surface-low px-2 text-xs font-medium text-nb-on-surface focus:border-nb-primary focus:outline-none"
                                value={link.exportId}
                                disabled={publishBusy}
                                onChange={(e) =>
                                  void rebindLink(link.id, { exportId: e.target.value })
                                }
                              >
                                {exportsList.map((exp) => (
                                  <option key={exp.id} value={exp.id}>
                                    {formatExportLabel(exp)}
                                    {exp.id === latestExportId ? " (latest)" : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                                Access Level
                              </label>
                              <select aria-label="Access Level"
                                className="h-8 w-full rounded-lg border border-nb-outline-variant/30 bg-nb-surface-low px-2 text-xs font-medium text-nb-on-surface focus:border-nb-primary focus:outline-none"
                                value={isPublic ? "public" : "unlisted"}
                                disabled={publishBusy}
                                onChange={(e) =>
                                  void rebindLink(link.id, {
                                    visibility: e.target.value as "public" | "unlisted",
                                  })
                                }
                              >
                                <option value="unlisted">Unlisted</option>
                                <option value="public">Public</option>
                              </select>
                            </div>
                          </div>
                        )}

                        {path && (
                          <div className="flex items-center gap-2 pt-1">
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-8 flex-1 text-xs"
                              onClick={() => {
                                void navigator.clipboard
                                  .writeText(`${window.location.origin}${path}`)
                                  .then(
                                    () => showNotification("Direct PDF link copied", "success"),
                                    () => showNotification("Could not copy link", "error")
                                  );
                              }}
                            >
                              <Copy size={13} className="mr-1" /> Copy Link
                            </Button>
                            <a
                              href={path}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-nb-outline-variant/30 px-3 text-xs font-semibold text-nb-primary hover:bg-nb-surface-low"
                            >
                              Open <ExternalLink size={13} />
                            </a>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {canManage && !isArchived && (
                showCreateLink ? (
                  <form className="space-y-3 rounded-xl border border-nb-primary/40 bg-nb-surface p-3.5 shadow-sm" onSubmit={(event) => { event.preventDefault(); if (!publishBusy && exportsList.length && orgSlug) void createLink(); }}>
                    <p className="text-xs font-bold text-nb-on-surface">Create New Share Link</p>
                    <TextField
                      label="Link Name"
                      value={newLinkName}
                      onChange={(e) => setNewLinkName(e.target.value)}
                      placeholder="e.g. State Championship, Judges…"
                    />
                    <div>
                      <label className="mb-1 block text-nb-caption font-medium text-nb-on-surface-variant">
                        Version
                      </label>
                      <select aria-label="Version"
                        className="h-9 w-full rounded-lg border border-nb-outline-variant/30 bg-nb-surface px-2.5 text-sm text-nb-on-surface focus:border-nb-primary focus:outline-none"
                        value={newLinkExportId}
                        onChange={(e) => setNewLinkExportId(e.target.value)}
                      >
                        {exportsList.map((exp) => (
                          <option key={exp.id} value={exp.id}>
                            {formatExportLabel(exp)}
                            {exp.id === latestExportId ? " (latest)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-nb-caption font-medium text-nb-on-surface-variant">
                        Visibility
                      </label>
                      <select aria-label="Visibility"
                        className="h-9 w-full rounded-lg border border-nb-outline-variant/30 bg-nb-surface px-2.5 text-sm text-nb-on-surface focus:border-nb-primary focus:outline-none"
                        value={newLinkVisibility}
                        onChange={(e) =>
                          setNewLinkVisibility(e.target.value as "unlisted" | "public")
                        }
                      >
                        <option value="unlisted">Unlisted (anyone with direct link)</option>
                        <option value="public">Public (catalog & public notebooks query)</option>
                      </select>
                    </div>
                    <div className="flex gap-2 pt-1">
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        className="flex-1"
                        disabled={publishBusy || !exportsList.length || !orgSlug}
                      >
                        <Link2 size={14} className="mr-1" /> Create Link
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={publishBusy}
                        onClick={() => setShowCreateLink(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full py-2 font-semibold"
                    disabled={!exportsList.length || !orgSlug}
                    onClick={() => {
                      setNewLinkExportId(
                        selectedExportId !== "latest"
                          ? selectedExportId
                          : latestExportId || exportsList[0]?.id || ""
                      );
                      setShowCreateLink(true);
                    }}
                  >
                    <Plus size={14} className="mr-1" /> New share link
                  </Button>
                )
              )}
            </div>
          )}
        </NotebookSideRail>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-col gap-2 border-b border-nb-outline-variant/25 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 md:px-4">
        {latestCreatedAt && <p className="text-nb-caption text-nb-on-surface-variant">Latest {new Date(latestCreatedAt).toLocaleString()}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            className="min-h-9 flex-1 sm:flex-none"
            disabled={busy || isArchived}
            title={isArchived ? "Archived notebooks cannot be compiled" : undefined}
            onClick={() => void runCompile()}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {busy ? "Compiling…" : "Compile"}
          </Button>
          {pdfUrl && (
            <Button
              variant="secondary"
              size="sm"
              className="min-h-9"
              disabled={savingVersion || isArchived || atVersionLimit}
              title={
                atVersionLimit
                  ? `Version limit reached (${MAX_COMPILE_EXPORTS}). Delete an older version to save.`
                  : "Save current compile as a permanent version"
              }
              onClick={() => void handleSaveVersion()}
            >
              {savingVersion ? <Loader2 size={14} className="animate-spin" /> : null}
              Save version
            </Button>
          )}
          {pdfUrl && (
            <Button
              variant="secondary"
              size="sm"
              className="min-h-9"
              onClick={() => {
                const a = document.createElement("a");
                a.href = pdfUrl;
                a.download = `${notebookSummary?.name || "notebook"}.pdf`;
                a.target = "_blank";
                a.click();
              }}
            >
              <Download size={14} /> PDF
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="min-h-9 min-w-9"
            disabled={busy}
            aria-label="Refresh PDF"
            onClick={() => {
              void loadExports().then((id) => {
                void loadPdf(id);
                void loadShareLinks();
              });
            }}
          >
            <RefreshCcw size={14} />
          </Button>
        </div>
      </header>
          <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {pdfUrl ? (
            <LatexPreview latexContent="" pdfUrl={pdfUrl} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center text-nb-caption text-nb-on-surface-variant">
              <p>No compiled PDF yet.</p>
              {isArchived ? (
                <p className="text-xs text-nb-on-surface-variant/70">
                  This notebook is archived. Unarchive it to compile.
                </p>
              ) : (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void runCompile()}>
                  Compile now
                </Button>
              )}
            </div>
          )}
        </div>
          </div>
      </div>

      <ContextMenu open={Boolean(ctx)} x={ctx?.x ?? 0} y={ctx?.y ?? 0} items={ctx?.items ?? []} onClose={() => setCtx(null)} />
      <ConfirmationDialog
        isOpen={Boolean(revokeLinkId)}
        title="Revoke share link?"
        message="Anyone with this URL will lose access. You can create a new link later."
        variant="danger"
        confirmLabel="Revoke"
        onConfirm={() => void confirmRevokeLink()}
        onCancel={() => setRevokeLinkId(null)}
      />
      <ConfirmationDialog
        isOpen={confirmEmptyCompile}
        title="No matching entries"
        message="No entries match the current filters. Compile a notebook with no entries?"
        variant="warning"
        confirmLabel="Compile anyway"
        onConfirm={() => {
          setConfirmEmptyCompile(false);
          emptyCompileResolve.current?.(true);
          emptyCompileResolve.current = null;
        }}
        onCancel={() => {
          setConfirmEmptyCompile(false);
          emptyCompileResolve.current?.(false);
          emptyCompileResolve.current = null;
        }}
      />
    </div>
  );
}
