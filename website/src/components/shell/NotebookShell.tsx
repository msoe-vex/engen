"use client";

import {
  Children,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelGroupHandle,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import { saveAs } from "file-saver";
import toast from "react-hot-toast";
import {
  NOTEBOOK_SCHEMA_VERSION,
  type EntryMetadata,
  type NotebookSummary,
} from "@engineering-notebook/shared";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import TextPromptDialog from "@/components/dialogs/TextPromptDialog";
import { Button, Dialog, EmptyState, LoadingBlock, Select, Skeleton, SkeletonLines } from "@/components/ui";
import { getNotebookActions } from "@/lib/objectActions";
import { showNotification } from "@/components/overlays/Notification";
import { cloudApi } from "@/lib/api/api";
import { isOrgAdminRole } from "@/lib/workspace/roles";
import { formatCloudError, isForbiddenError, isNotFoundError } from "@/lib/api/errors";
import { ShareNotebookDialog } from "@/components/notebook/ShareNotebookDialog";
import {
  subscribeNotebookEvents,
  type NotebookRealtimeEvent,
} from "@/lib/api/notebookEvents";
import {
  collectAssetIdsFromTipTap,
  remapIdList,
  remapTipTapAssetIds,
} from "@/lib/export/zipAssets";
import { exportNotebookZipV5, importNotebookZip, isNewBackupArchive, notebookImportPatch, type ZipAssetBlob } from "@/lib/export/zipV5";
import {
  activateCloudWorkspaceBridge,
  deactivateCloudWorkspaceBridge,
} from "@/lib/workspace/workspaceBridge";
import { setWorkspaceHeader } from "@/lib/workspace/workspaceHeaderStore";
import { workspaceState } from "@/lib/workspace/workspaceState";
import type { NotebookMetadata } from "@/lib/notebook/metadata";
import { useNarrowViewport } from "@/hooks/useDevice";
import { useNotebookJobToasts } from "@/hooks/useNotebookJobToasts";
import { NotebookEntryList } from "@/components/notebook/NotebookEntryList";
import { NotebookSideRailCollapsedStrip, usePersistedCollapsed } from "@/components/shell/NotebookSideRail";
import {
  NotebookSectionBottomTabs,
  NotebookSectionStrip,
} from "@/components/shell/NotebookSectionNav";
import { NotebookWorkspaceProvider } from "@/components/notebook/NotebookWorkspaceContext";
import type { EntryMeta } from "@/components/notebook/notebook-types";
import {
  MOBILE_ENTRY_LIST_DRAWER,
  MOBILE_ENTRY_LIST_PANEL,
  NOTEBOOK_CONTENT_SHELL,
} from "@/lib/notebook/mobileLayout";

function entryFromApi(raw: Record<string, unknown>): EntryMeta {
  return {
    title: String(raw.title ?? ""),
    folderId: (raw.folderId as string | null | undefined) ?? null,
    order: Number(raw.order ?? 0),
    explorerOrder:
      raw.explorerOrder !== undefined ? Number(raw.explorerOrder) : undefined,
    date: String(raw.date ?? ""),
    phase: (raw.phase as string | null | undefined) ?? null,
    authors: Array.isArray(raw.authors) ? (raw.authors as string[]) : [],
    assetIds: Array.isArray(raw.assetIds) ? (raw.assetIds as string[]) : undefined,
    isTemplate: Boolean(raw.isTemplate),
    hidden: Boolean(raw.hidden),
    tags: Array.isArray(raw.tags) ? (raw.tags as EntryMeta["tags"]) : undefined,
    isValid: raw.isValid as boolean | undefined,
    validationErrors: Array.isArray(raw.validationErrors)
      ? (raw.validationErrors as string[])
      : undefined,
    createdAt: raw.createdAt ? String(raw.createdAt) : undefined,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
    deletedAt: raw.deletedAt ? String(raw.deletedAt) : raw.deletedAt === null ? null : undefined,
    openCommentCount:
      raw.openCommentCount !== undefined ? Number(raw.openCommentCount) : undefined,
    commentCount: raw.commentCount !== undefined ? Number(raw.commentCount) : undefined,
  };
}

function entriesFromApi(
  raw: Record<string, Record<string, unknown> | EntryMeta>
): Record<string, EntryMeta> {
  const next: Record<string, EntryMeta> = {};
  for (const [id, meta] of Object.entries(raw)) {
    next[id] = entryFromApi(meta as Record<string, unknown>);
  }
  return next;
}

type ConfirmState = {
  title: string;
  message: string;
  variant: "danger" | "warning" | "info";
  confirmText?: string;
  onConfirm: () => void;
} | null;

type PromptState = {
  title: string;
  label?: string;
  initialValue: string;
  onConfirm: (value: string) => void;
  allowEmpty?: boolean;
} | null;

const SUBNAV = [
  {
    id: "entries",
    label: "Entries",
    match: (p: string) =>
      !p.includes("/schedule") &&
      !p.includes("/members") &&
      !p.includes("/setup") &&
      !p.includes("/team") &&
      !p.includes("/calendar") &&
      !p.includes("/compile") &&
      !p.includes("/judge") &&
      !p.includes("/trash"),
  },
  { id: "schedule", label: "Calendar", match: (p: string) => p.includes("/schedule") || p.includes("/calendar") },
  { id: "compile", label: "Compile", match: (p: string) => p.includes("/compile") },
  { id: "judge", label: "Judge", match: (p: string) => p.includes("/judge") },
  { id: "members", label: "Contributors", match: (p: string) => p.includes("/members") || p.includes("/contributors") },
  { id: "trash", label: "Trash", match: (p: string) => p.includes("/trash") },
  { id: "setup", label: "Settings", match: (p: string) => p.includes("/setup") || p.includes("/team") || p.includes("/settings") },
] as const;

export function NotebookShell({ children }: { children: ReactNode }) {
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const orgId = String(params.orgId);
  const notebookId = String(params.notebookId);
  const basePath = `/org/${orgId}/notebook/${notebookId}`;
  const activeEntryId = pathname.includes("/entry/")
    ? pathname.split("/entry/")[1]?.split("/")[0] ?? null
    : null;
  const [optimisticEntryId, setOptimisticEntryId] = useState<string | null>(null);

  useEffect(() => {
    if (!optimisticEntryId) return;
    if (activeEntryId === optimisticEntryId) {
      queueMicrotask(() => setOptimisticEntryId(null));
      return;
    }
    // Left the entries section without landing on the optimistic id.
    if (!pathname.includes("/entry/")) {
      queueMicrotask(() => setOptimisticEntryId(null));
    }
  }, [activeEntryId, optimisticEntryId, pathname]);
  const showEntryList = SUBNAV[0].match(pathname || "");
  /** Calendar + compile need a definite height so the main pane fills (not content-sized scroll). */
  const fillHeightMain =
    pathname.includes("/schedule") ||
    pathname.includes("/calendar") ||
    pathname.includes("/compile") ||
    pathname.includes("/judge");

  const [notebookName, setNotebookName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [userRole, setUserRole] = useState<string | null>(null);
  const canManage = isOrgAdminRole(userRole);
  const [notebookSummary, setNotebookSummary] = useState<NotebookSummary | null>(null);
  const isArchived = Boolean(notebookSummary?.archivedAt);
  const [folders, setFolders] = useState<
    Record<string, { name: string; parentId: string | null; order: number }>
  >({});
  const [entries, setEntries] = useState<Record<string, EntryMeta>>({});
  const [assets, setAssets] = useState<Awaited<ReturnType<typeof cloudApi.listAssets>>>([]);
  const [error, setErrorState] = useState<string | null>(null);
  const [notebookUnavailable, setNotebookUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  /** Action/load errors → toast (no sticky banner). Keep `error` in context for rare inline use. */
  const setError = useCallback((message: string | null) => {
    setErrorState(message);
    if (message) showNotification(formatCloudError(message), "error");
  }, []);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [movingEntry, setMovingEntry] = useState<string | null>(null);
  const [moveDestination, setMoveDestination] = useState("");
  const [listCollapsed, setListCollapsed] = usePersistedCollapsed(
    `ene:rail:${notebookId}:entries`,
    false
  );
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const explorerPanelGroupRef = useRef<ImperativePanelGroupHandle>(null);
  const explorerPanelRef = useRef<ImperativePanelHandle>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowViewport();

  const EXPLORER_DEFAULT_LAYOUT = [22, 78] as const;

  function refresh() {
    setReloadToken((n) => n + 1);
  }

  const showConfirm = useCallback(
    (
      title: string,
      message: string,
      onConfirm: () => void,
      variant: "danger" | "warning" | "info" = "danger",
      confirmText?: string
    ) => {
      setConfirm({ title, message, variant, onConfirm, confirmText });
    },
    []
  );

  const showPrompt = useCallback(
    (title: string, initialValue: string, onConfirm: (value: string) => void, label?: string, allowEmpty?: boolean) => {
      setPrompt({ title, initialValue, onConfirm, label, allowEmpty });
    },
    []
  );

  // Hard reset chrome only when switching notebooks (not on soft refresh / SSE).
  useEffect(() => {
    queueMicrotask(() => {
      setInitialLoaded(false);
      setNotebookUnavailable(false);
    });
  }, [orgId, notebookId]);

  const orgMetaCacheRef = useRef<{ orgId: string; name?: string; role?: string | null } | null>(
    null
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      void (async () => {
        try {
          const needOrg =
            !orgMetaCacheRef.current || orgMetaCacheRef.current.orgId !== orgId;
          const [nb, entryRes, assetList, org] = await Promise.all([
            cloudApi.getNotebook(orgId, notebookId),
            cloudApi.listEntries(orgId, notebookId),
            cloudApi.listAssets(orgId, notebookId).catch(() => [] as typeof assets),
            needOrg
              ? cloudApi.getOrg(orgId).catch(() => null)
              : Promise.resolve(null),
          ]);
          if (cancelled) return;
          setNotebookName(nb.title || nb.name);
          if (org?.name) {
            setOrgName(org.name);
            orgMetaCacheRef.current = {
              orgId,
              name: org.name,
              role: org.role ?? null,
            };
          }
          if (org?.role) setUserRole(org.role);
          setFolders(nb.folders ?? {});
          setEntries(entriesFromApi(entryRes.entries as Record<string, Record<string, unknown>>));
          setAssets(assetList);
          setNotebookSummary({
            schemaVersion: NOTEBOOK_SCHEMA_VERSION,
            orgId,
            name: nb.name,
            title: nb.title,
            subtitle: nb.subtitle,
            logoAssetId: nb.logoAssetId,
            folders: nb.folders ?? {},
            access: nb.access,
            phases: nb.phases as NotebookSummary["phases"],
            contributorUids: nb.contributorUids,
            latestExportId: nb.latestExportId,
            lastPreviewSettings: nb.lastPreviewSettings,
            lastPreviewFilter: nb.lastPreviewFilter,
            publicExportId: nb.publicExportId,
            archivedAt: nb.archivedAt,
            createdAt: nb.createdAt,
            updatedAt: nb.updatedAt ?? new Date().toISOString(),
            publicAccess: nb.publicAccess,
            publicKey: nb.publicKey,
            publishedAt: nb.publishedAt,
            publishedBy: nb.publishedBy,
          });
          setNotebookUnavailable(false);
          setErrorState(null);
        } catch (err) {
          if (cancelled) return;
          setNotebookSummary(null);
          setEntries({});
          setFolders({});
          setAssets([]);
          setNotebookUnavailable(true);
          setErrorState(formatCloudError(err, "Notebook unavailable"));
          // No toast on missing/forbidden notebook — EmptyState is the UI.
          if (!isNotFoundError(err) && !isForbiddenError(err)) {
            showNotification(formatCloudError(err), "error");
          }
        } finally {
          if (!cancelled) setInitialLoaded(true);
        }
      })();
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, notebookId, reloadToken]);

  useNotebookJobToasts(orgId, notebookId, initialLoaded && !notebookUnavailable);

  useEffect(() => {
    if (!initialLoaded || notebookUnavailable) return;
    const ac = new AbortController();
    const onEvent = (event: NotebookRealtimeEvent) => {
      if (event.type === "ping") return;
      if (event.type === "entry.upserted") {
        const next = entryFromApi(event.entry);
        setEntries((prev) => ({ ...prev, [event.entryId]: next }));
        return;
      }
      if (event.type === "entry.deleted") {
        setEntries((prev) => {
          if (!(event.entryId in prev)) return prev;
          const copy = { ...prev };
          delete copy[event.entryId];
          return copy;
        });
        return;
      }
      if (event.type === "notebook.updated") {
        const nb = event.notebook;
        setNotebookSummary((prev) => {
          if (!prev) return prev;
          const next = { ...prev };
          if (nb.name !== undefined) next.name = String(nb.name);
          if (nb.title !== undefined) next.title = String(nb.title);
          if (nb.subtitle !== undefined) next.subtitle = nb.subtitle as string | undefined;
          if (nb.logoAssetId !== undefined) {
            next.logoAssetId = nb.logoAssetId as string | undefined;
          }
          if (nb.folders !== undefined) {
            next.folders = nb.folders as NotebookSummary["folders"];
          }
          if (nb.access !== undefined) {
            next.access = nb.access as NotebookSummary["access"];
          }
          if (nb.phases !== undefined) {
            next.phases = nb.phases as NotebookSummary["phases"];
          }
          if (nb.latestExportId !== undefined) {
            next.latestExportId = nb.latestExportId as string | undefined;
          }
          if (nb.lastPreviewSettings !== undefined) {
            next.lastPreviewSettings = nb.lastPreviewSettings as NotebookSummary["lastPreviewSettings"];
          }
          if (nb.lastPreviewFilter !== undefined) {
            next.lastPreviewFilter = nb.lastPreviewFilter as NotebookSummary["lastPreviewFilter"];
          }
          if (nb.publicExportId !== undefined) {
            next.publicExportId =
              nb.publicExportId === null
                ? undefined
                : (nb.publicExportId as string | undefined);
          }
          if (nb.archivedAt !== undefined) {
            next.archivedAt = nb.archivedAt as string | null | undefined;
          }
          if (nb.publicAccess !== undefined) {
            next.publicAccess = nb.publicAccess as NotebookSummary["publicAccess"];
          }
          if (nb.publicKey !== undefined) {
            next.publicKey =
              nb.publicKey === null ? undefined : (nb.publicKey as string | undefined);
          }
          if (nb.publishedAt !== undefined) {
            next.publishedAt =
              nb.publishedAt === null ? undefined : (nb.publishedAt as string | undefined);
          }
          if (nb.publishedBy !== undefined) {
            next.publishedBy =
              nb.publishedBy === null ? undefined : (nb.publishedBy as string | undefined);
          }
          if (nb.contributorUids !== undefined) {
            next.contributorUids = nb.contributorUids as string[] | undefined;
          }
          next.updatedAt = String(nb.updatedAt ?? prev.updatedAt);
          return next;
        });
        if (nb.name !== undefined || nb.title !== undefined) {
          setNotebookName(String(nb.title || nb.name || ""));
        }
        if (nb.folders !== undefined) {
          setFolders(
            nb.folders as Record<
              string,
              { name: string; parentId: string | null; order: number }
            >
          );
        }
        return;
      }
      if (event.type === "entries.changed") {
        // Soft refetch entry list — do not bump reloadToken (that flashed the full shell).
        void cloudApi
          .listEntries(orgId, notebookId)
          .then((res) => {
            if (!ac.signal.aborted) {
              setEntries(entriesFromApi(res.entries as Record<string, Record<string, unknown>>));
            }
          })
          .catch(() => {
            /* keep current */
          });
      }
    };
    subscribeNotebookEvents(orgId, notebookId, onEvent, ac.signal);
    return () => ac.abort();
  }, [orgId, notebookId, initialLoaded, notebookUnavailable]);

  const notebookMetadata: NotebookMetadata = useMemo(
    () => ({
      version: 5,
      entries: Object.fromEntries(
        Object.entries(entries)
          .filter(([, e]) => !e.deletedAt)
          .map(([id, e]) => [
            id,
            {
              title: e.title,
              authors: e.authors ?? [],
              phase: e.phase,
              createdAt: e.createdAt ?? "",
              updatedAt: e.updatedAt ?? "",
              date: e.date,
              filename: id,
              order: e.order,
              isTemplate: e.isTemplate,
            },
          ])
      ),
      phases: (notebookSummary?.phases as NotebookMetadata["phases"]) || {},
      team: {
        teamName: "",
        teamNumber: "",
        organization: "",
        members: {},
      },
    }),
    [entries, notebookSummary]
  );

  useEffect(() => {
    workspaceState.setMetadata(notebookMetadata);
  }, [notebookMetadata]);

  useEffect(() => {
    const bridge = {
      orgId,
      notebookId,
      basePath,
      router: { push: router.push.bind(router), replace: router.replace.bind(router) },
      refresh,
    };
    activateCloudWorkspaceBridge(bridge);
    return () => deactivateCloudWorkspaceBridge(bridge);
  }, [orgId, notebookId, basePath, router]);

  async function handleExportZip() {
    setBusy(true);
    setError(null);
    try {
      let pendingToast: string | undefined;
      try {
        const started = await cloudApi.startBackupExport(orgId, notebookId);
        pendingToast = showNotification("Preparing notebook backup…", "loading") as string;
        for (let i = 0; i < 60; i++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          const job = await cloudApi.getJob(orgId, notebookId, started.jobId);
          const status = String((job.job as { status?: string }).status || "");
          if (status === "failed") throw new Error(String((job.job as { error?: string }).error || "Backup failed"));
          if (status === "succeeded") {
            const artifact = await cloudApi.getBackupExport(orgId, notebookId, started.jobId);
            const file = await fetch(artifact.url);
            saveAs(await file.blob(), `${notebookName.replace(/\s+/g, "-").toLowerCase() || "notebook"}.zip`);
            toast.dismiss(pendingToast);
            toast.remove(pendingToast);
            showNotification("Notebook backup exported", "success");
            return;
          }
        }
        throw new Error("Backup timed out");
      } catch (err) {
        if (pendingToast) {
          toast.dismiss(pendingToast);
          toast.remove(pendingToast);
        }
        if (!/503|not configured|unavailable/i.test((err as Error).message)) throw err;
      }
      const tipTapByEntryId: Record<string, unknown> = {};
      const entryMeta: Record<string, EntryMetadata> = {};
      const assetIds = new Set<string>();

      for (const [id, meta] of Object.entries(entries)) {
        if (meta.deletedAt) continue; // Trash excluded from ZIP backup
        entryMeta[id] = {
          title: meta.title,
          authors: meta.authors ?? [],
          phase: meta.phase,
          createdAt: meta.createdAt ?? new Date().toISOString(),
          updatedAt: meta.updatedAt ?? new Date().toISOString(),
          date: meta.date,
          folderId: meta.folderId,
          order: meta.order,
          explorerOrder: meta.explorerOrder,
          isTemplate: meta.isTemplate,
          tags: meta.tags,
          assetIds: meta.assetIds,
          resources: undefined,
          references: undefined,
        };
        for (const aid of meta.assetIds || []) assetIds.add(aid);
        try {
          const doc = await cloudApi.getEntryContent(orgId, notebookId, id);
          tipTapByEntryId[id] = doc;
          collectAssetIdsFromTipTap(doc, assetIds);
        } catch {
          tipTapByEntryId[id] = { type: "doc", content: [] };
        }
      }

      const membersList = await cloudApi.listNotebookMembers(orgId, notebookId).catch(() => []);
      const membersMap = Object.fromEntries(
        membersList.map((m) => [
          m.id,
          {
            name: m.name,
            role: m.role,
            order: m.order,
            imageAssetId: m.imageAssetId,
          },
        ])
      );
      for (const m of membersList) {
        if (m.imageAssetId) assetIds.add(m.imageAssetId);
      }

      const summary: NotebookSummary = {
        ...(notebookSummary ?? {
          schemaVersion: NOTEBOOK_SCHEMA_VERSION,
          orgId,
          name: notebookName,
          folders,
          updatedAt: new Date().toISOString(),
        }),
        folders: notebookSummary?.folders ?? folders,
        logoAssetId: notebookSummary?.logoAssetId,
        phases: notebookSummary?.phases,
        access: notebookSummary?.access,
      };
      if (summary.logoAssetId) assetIds.add(summary.logoAssetId);

      // Prefer listed assets; also pull any referenced ids not in the list.
      const assetBlobs: Record<string, ZipAssetBlob> = {};
      const listed = new Map(assets.map((a) => [a.id, a]));
      for (const assetId of assetIds) {
        try {
          const { url, asset } = await cloudApi.getAssetUrl(orgId, notebookId, assetId);
          const res = await fetch(url);
          if (!res.ok) continue;
          const bytes = new Uint8Array(await res.arrayBuffer());
          assetBlobs[assetId] = {
            bytes,
            contentType:
              asset.contentType || listed.get(assetId)?.contentType || res.headers.get("content-type") || undefined,
          };
        } catch (err) {
          console.warn("ZIP export skipped asset", assetId, err);
        }
      }

      const blob = await exportNotebookZipV5({
        summary,
        entries: entryMeta,
        tipTapByEntryId,
        members: membersMap,
        assets: assetBlobs,
      });
      saveAs(blob, `${notebookName.replace(/\s+/g, "-").toLowerCase() || "notebook"}.zip`);
      showNotification("Notebook exported", "success");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleImportZip(file: File) {
    setBusy(true);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      if (await isNewBackupArchive(buf)) {
        let pendingToast: string | undefined;
        try {
          const started = await cloudApi.startBackupImport(orgId, notebookId, file);
          pendingToast = showNotification("Importing notebook backup…", "loading") as string;
          for (let i = 0; i < 60; i++) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            const job = await cloudApi.getJob(orgId, notebookId, started.jobId);
            const status = String((job.job as { status?: string }).status || "");
            if (status === "failed") throw new Error(String((job.job as { error?: string }).error || "Backup import failed"));
            if (status === "succeeded") {
              refresh();
              toast.dismiss(pendingToast);
              toast.remove(pendingToast);
              showNotification("Notebook imported", "success");
              return;
            }
          }
          throw new Error("Backup import timed out");
        } catch (err) {
          if (pendingToast) {
            toast.dismiss(pendingToast);
            toast.remove(pendingToast);
          }
          if (!/503|not configured|unavailable/i.test((err as Error).message)) throw err;
        }
      }
      const {
        summary,
        entries: imported,
        tipTapByEntryId,
        members: importedMembers,
        assets: importedAssets,
      } = await importNotebookZip(buf, orgId, notebookName);

      // Re-upload binaries → new asset ids (always remap so TipTap / logo / roster stay consistent).
      const assetIdMap = new Map<string, string>();
      for (const [oldId, blob] of Object.entries(importedAssets)) {
        try {
          const contentType = blob.contentType || "application/octet-stream";
          const asset = await cloudApi.uploadNotebookAsset(
            orgId,
            notebookId,
            blob.bytes,
            contentType
          );
          assetIdMap.set(oldId, asset.id);
        } catch (err) {
          console.warn("ZIP import skipped asset", oldId, err);
        }
      }

      const remapAsset = (id?: string | null) =>
        id ? assetIdMap.get(id) ?? id : undefined;

      await cloudApi.patchNotebook(orgId, notebookId, notebookImportPatch(summary, notebookName, assetIdMap));
      if (summary.compileSettings) {
        await cloudApi.saveCompileSettings(orgId, notebookId, summary.compileSettings);
      }

      for (const [, m] of Object.entries(importedMembers)) {
        try {
          await cloudApi.createNotebookMember(orgId, notebookId, {
            name: m.name,
            role: m.role,
            order: m.order,
            imageAssetId: remapAsset(m.imageAssetId),
          });
        } catch {
          /* ignore duplicates / ACL */
        }
      }

      for (const [id, meta] of Object.entries(imported)) {
        const assetIds = remapIdList(meta.assetIds, assetIdMap);
        try {
          await cloudApi.patchEntry(orgId, notebookId, id, {
            title: meta.title,
            authors: meta.authors,
            phase: meta.phase,
            date: meta.date,
            folderId: meta.folderId,
            order: meta.order,
            explorerOrder: meta.explorerOrder,
            isTemplate: meta.isTemplate,
            tags: meta.tags,
            assetIds,
            resources: meta.resources,
            references: meta.references,
          });
        } catch {
          await cloudApi.createEntry(orgId, notebookId, {
            id,
            title: meta.title,
            folderId: meta.folderId,
            order: meta.order,
            explorerOrder: meta.explorerOrder,
            date: meta.date,
            phase: meta.phase,
            authors: meta.authors,
            isTemplate: meta.isTemplate,
            tags: meta.tags,
          });
          if (assetIds?.length || meta.tags?.length) {
            await cloudApi.patchEntry(orgId, notebookId, id, { assetIds, tags: meta.tags }).catch(() => undefined);
          }
        }
        const rawDoc = tipTapByEntryId[id];
        if (rawDoc !== undefined) {
          const doc = remapTipTapAssetIds(rawDoc, assetIdMap);
          await cloudApi.putEntryContent(orgId, notebookId, id, doc);
        }
      }
      refresh();
      showNotification("Notebook imported", "success");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const exportZipRef = useRef(handleExportZip);
  const busyRef = useRef(busy);

  useEffect(() => {
    exportZipRef.current = handleExportZip;
  });

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!initialLoaded || notebookUnavailable || busy) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("action") !== "export") return;
    url.searchParams.delete("action");
    window.history.replaceState(window.history.state, "", url);
    void exportZipRef.current();
  }, [initialLoaded, notebookUnavailable, busy, notebookId]);

  const activeNav = SUBNAV.find((t) => t.match(pathname || ""))?.id ?? "entries";

  const navItems = useMemo(
    () =>
      SUBNAV.map((item) => ({
        id: item.id,
        label: item.label,
        href:
          item.id === "entries"
            ? basePath
            : item.id === "schedule"
              ? `${basePath}/schedule`
              : item.id === "compile"
                ? `${basePath}/compile`
                : item.id === "judge"
                  ? `${basePath}/judge`
                  : item.id === "members"
                    ? `${basePath}/members`
                    : item.id === "trash"
                      ? `${basePath}/trash`
                      : `${basePath}/setup`,
      })),
    [basePath]
  );

  const closeMobileExplorer = useCallback(() => {
    if (mobileDrawerRef.current?.contains(document.activeElement)) {
      document.querySelector<HTMLButtonElement>('button[aria-label="Open entry list"]')?.focus();
    }
    setMobileExplorerOpen(false);
  }, []);

  useEffect(() => {
    if (narrow || !showEntryList || notebookUnavailable) return;
    if (listCollapsed) explorerPanelRef.current?.collapse();
    else explorerPanelRef.current?.expand();
  }, [listCollapsed, narrow, showEntryList, notebookUnavailable]);

  // Close drawer when opening another entry.
  useEffect(() => {
    if (narrow && activeEntryId) {
      queueMicrotask(closeMobileExplorer);
    }
  }, [narrow, activeEntryId, closeMobileExplorer]);

  useEffect(() => {
    setWorkspaceHeader({
      orgId,
      notebookId,
      orgName,
      notebookName,
      isArchived,
      menuItems: notebookUnavailable
        ? []
        : getNotebookActions(notebookSummary, {
            canManage,
            isArchived,
            onSettings: () => router.push(`${basePath}/setup`),
            onRename: () => showPrompt("Rename notebook", notebookName, (next) => {
              void cloudApi.patchNotebook(orgId, notebookId, { name: next, title: next })
                .then(refresh).catch((err) => setError((err as Error).message));
            }),
            onShare: canManage ? () => setShareOpen(true) : undefined,
            onExport: () => {
              if (!busyRef.current) void exportZipRef.current();
            },
            onImport: () => {
              if (!busyRef.current) importRef.current?.click();
            },
            onToggleArchive: () => showConfirm(
              isArchived ? "Unarchive notebook?" : "Archive notebook?",
              isArchived ? "Restore write access to this notebook?" : "Make this notebook read-only until it is unarchived?",
              () => {
                const request = isArchived
                  ? cloudApi.unarchiveNotebook(orgId, notebookId)
                  : cloudApi.archiveNotebook(orgId, notebookId);
                void request.then(refresh).catch((err) => setError((err as Error).message));
              },
              isArchived ? "info" : "warning",
              isArchived ? undefined : notebookName
            ),
            onDelete: () => showConfirm(
              "Delete notebook?",
              "Delete this notebook and all entries? This cannot be undone.",
              () => {
                void cloudApi.deleteNotebook(orgId, notebookId)
                  .then(() => router.push(`/org/${orgId}`))
                  .catch((err) => setError((err as Error).message));
              },
              "danger",
              notebookName
            ),
          }),
    });
    return () => setWorkspaceHeader(null);
  }, [
    orgId,
    notebookId,
    basePath,
    orgName,
    notebookName,
    notebookSummary,
    isArchived,
    notebookUnavailable,
    canManage,
    showPrompt,
    showConfirm,
    setError,
    router,
  ]);

  const ctx = {
    orgId,
    notebookId,
    notebookName,
    notebookSummary,
    isArchived,
    initialLoaded,
    notebookUnavailable,
    folders,
    entries,
    assets,
    error,
    busy,
    canManage,
    refresh,
    setEntries,
    setFolders,
    setError,
    setBusy,
    setNotebookSummary,
    showConfirm,
    showPrompt,
    showMoveEntry: (id: string) => {
      setMoveDestination(entries[id]?.folderId ?? "");
      setMovingEntry(id);
    },
    isNarrowViewport: narrow,
    openMobileExplorer: () => setMobileExplorerOpen(true),
    optimisticEntryId,
    setOptimisticEntryId,
  };

  const pendingOpen =
    Boolean(optimisticEntryId) && optimisticEntryId !== activeEntryId;
  const pendingMeta = pendingOpen && optimisticEntryId ? entries[optimisticEntryId] : null;

  // Next may pass `children` as an array; Children.map assigns stable keys.
  const pageChildren = Children.map(children, (child) => child);

  const entryMain = (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-nb-surface">
      <div
        className={
          activeEntryId || pendingOpen
            ? "relative min-h-0 flex-1 overflow-hidden"
            : "min-h-0 flex-1 overflow-y-auto p-4 md:p-6"
        }
      >
        <div
          className={
            activeEntryId
              ? "absolute inset-0 flex min-h-0 flex-col overflow-hidden"
              : undefined
          }
        >
          {pageChildren}
        </div>
        {pendingOpen ? (
          <div
            className="absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden bg-nb-surface"
            aria-busy
            aria-label="Opening entry"
          >
            <header className="shrink-0 border-b border-nb-outline-variant/20 px-4 py-2 md:px-6">
              <h1 className="break-words md:truncate text-xl font-bold tracking-tight text-nb-on-surface md:text-2xl">
                {pendingMeta?.title || "Untitled"}
              </h1>
              <Skeleton className="mt-2 h-4 w-40 max-w-full" />
            </header>
            <div className="min-h-0 flex-1 space-y-3 p-4 md:p-8">
              <Skeleton className="h-8 w-full max-w-xl" />
              <SkeletonLines lines={10} className="max-w-2xl" />
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );

  return (
    <NotebookWorkspaceProvider value={ctx}>
      {/* Single child: Provider re-renders `children` as an array; multiple siblings need keys. */}
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden text-nb-on-surface">
        <input
          ref={importRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleImportZip(file);
          }}
        />

        {initialLoaded && !notebookUnavailable && (
          <NotebookSectionStrip items={navItems} activeId={activeNav} />
        )}

        {initialLoaded && !notebookUnavailable && isArchived && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <span className="font-bold">Archived</span>
              <span>This notebook is read-only. Entries and settings cannot be modified.</span>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="secondary"
                className="h-6 text-xs border-amber-500/40 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200"
                onClick={() => {
                  showConfirm(
                    "Unarchive notebook?",
                    `Unarchiving "${notebookName}" will allow members to edit and create entries again.`,
                    () => {
                      void cloudApi
                        .unarchiveNotebook(orgId, notebookId)
                        .then(() => {
                          showNotification("Notebook unarchived", "success");
                          refresh();
                        })
                        .catch((err) => setError((err as Error).message));
                    },
                    "info",
                    "Unarchive"
                  );
                }}
              >
                Unarchive
              </Button>
            )}
          </div>
        )}

        <div className={NOTEBOOK_CONTENT_SHELL}>
          {initialLoaded && notebookUnavailable && (
            <div className="flex min-h-0 flex-1 items-center justify-center p-6">
              <EmptyState
                className="max-w-md"
                title={
                  error === "You don’t have access"
                    ? "You don’t have access to this notebook"
                    : "Notebook not found"
                }
                description={
                  error === "You don’t have access"
                    ? "Ask an org admin to grant access, or open a notebook from your org list."
                    : "This notebook may have been deleted, or the link is wrong. Fresh local data won’t match old URLs."
                }
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => router.push(`/org/${orgId}`)}>
                      Back to org
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => router.push("/")}>
                      Home
                    </Button>
                  </div>
                }
              />
            </div>
          )}
          {!initialLoaded && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-nb-surface">
              <LoadingBlock label="Loading notebook…" />
            </div>
          )}
          {/* Phone section nav is bottom tabs only (see NotebookSectionBottomTabs); no duplicate top strip. */}
          {!notebookUnavailable && showEntryList && narrow ? (
            activeEntryId ? (
              <>
                <div
                  ref={mobileDrawerRef}
                  className={`${MOBILE_ENTRY_LIST_DRAWER} ${mobileExplorerOpen ? "visible" : "invisible delay-200 motion-reduce:delay-0"} transition-[visibility]`}
                  inert={!mobileExplorerOpen}
                >
                  <button
                    type="button"
                    className={`absolute inset-0 bg-black/40 transition-opacity duration-200 motion-reduce:transition-none ${mobileExplorerOpen ? "opacity-100" : "opacity-0"}`}
                    aria-label="Close entry list"
                    onClick={closeMobileExplorer}
                  />
                  <div className={`${MOBILE_ENTRY_LIST_PANEL} transition-transform duration-200 ease-out motion-reduce:transition-none ${mobileExplorerOpen ? "translate-x-0" : "-translate-x-full"}`}>
                    <NotebookEntryList
                      activeEntryId={activeEntryId}
                      collapsed={false}
                      onToggleCollapsed={closeMobileExplorer}
                      basePath={basePath}
                    />
                  </div>
                </div>
                {entryMain}
              </>
            ) : (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <NotebookEntryList
                  activeEntryId={activeEntryId}
                  collapsed={false}
                  onToggleCollapsed={() => undefined}
                  basePath={basePath}
                  hideCollapseControl
                />
              </div>
            )
          ) : !notebookUnavailable && showEntryList ? (
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {listCollapsed && <NotebookSideRailCollapsedStrip label="Expand entry list" onExpand={() => setListCollapsed(false)} />}
            <PanelGroup
              ref={explorerPanelGroupRef}
              direction="horizontal"
              autoSaveId="nb-explorer-width"
              className="min-h-0 min-w-0 flex-1"
            >
              <Panel
                ref={explorerPanelRef}
                id="notebook-explorer"
                order={1}
                defaultSize={22}
                minSize={14}
                maxSize={42}
                collapsible
                collapsedSize={0}
                onCollapse={() => setListCollapsed(true)}
                onExpand={() => setListCollapsed(false)}
                className="min-h-0 transition-[flex-grow] duration-200 ease-out motion-reduce:transition-none"
              >
                <div className="h-full" inert={listCollapsed}>
                <NotebookEntryList
                  activeEntryId={activeEntryId}
                  collapsed={false}
                  onToggleCollapsed={() => setListCollapsed(true)}
                  basePath={basePath}
                />
                </div>
              </Panel>
              <PanelResizeHandle
                className={`shrink-0 bg-nb-outline-variant/20 transition-colors hover:bg-nb-primary/40 data-[resize-handle-active]:bg-nb-primary/50 ${listCollapsed ? "w-0" : "w-1.5"}`}
                title="Drag to resize · double-click to reset"
                onDoubleClick={() => {
                  explorerPanelGroupRef.current?.setLayout([...EXPLORER_DEFAULT_LAYOUT]);
                }}
              />
              <Panel
                id="notebook-main"
                order={2}
                defaultSize={78}
                minSize={40}
                className="flex min-h-0 flex-col"
              >
                {entryMain}
              </Panel>
            </PanelGroup>
            </div>
          ) : !notebookUnavailable ? (
            <section
              className={
                fillHeightMain
                  ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-nb-surface"
                  : "min-h-0 min-w-0 flex-1 overflow-auto bg-nb-surface"
              }
            >
              {fillHeightMain ? (
                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <div className="absolute inset-0 flex min-h-0 flex-col overflow-hidden">
                    {pageChildren}
                  </div>
                </div>
              ) : (
                <div className="p-4 md:p-6">{pageChildren}</div>
              )}
            </section>
          ) : null}
        </div>

        {initialLoaded && !notebookUnavailable && (
          <NotebookSectionBottomTabs items={navItems} activeId={activeNav} />
        )}


        <ShareNotebookDialog open={shareOpen} onClose={() => setShareOpen(false)} />

        <Dialog isOpen={Boolean(movingEntry)} title="Move entry" onClose={() => setMovingEntry(null)} footer={<>
          <Button variant="secondary" onClick={() => setMovingEntry(null)}>Cancel</Button>
          <Button onClick={() => {
            const id = movingEntry;
            const entry = id ? entries[id] : undefined;
            setMovingEntry(null);
            if (!id || !entry || isArchived) return;
            const destination = moveDestination || null;
            if (destination === entry.folderId) return;
            const orderedIds = Object.entries(entries)
              .filter(([otherId, other]) => otherId !== id && !other.deletedAt && (other.folderId ?? null) === destination)
              .sort((a, b) => (a[1].explorerOrder ?? 0) - (b[1].explorerOrder ?? 0))
              .map(([otherId]) => otherId);
            void cloudApi.reorderEntries(orgId, notebookId, { mode: "explorer", folderId: destination, orderedIds: [...orderedIds, id] })
              .then(refresh).catch((err) => { setError((err as Error).message); refresh(); });
          }}>Move</Button>
        </>}>
          <Select label="Destination" value={moveDestination} onChange={(event) => setMoveDestination(event.target.value)}>
            <option value="">Root</option>
            {Object.entries(folders).map(([id, folder]) => {
              const parts = [folder.name];
              const seen = new Set([id]);
              let parent = folder.parentId;
              while (parent && folders[parent] && !seen.has(parent)) {
                seen.add(parent);
                parts.unshift(folders[parent].name);
                parent = folders[parent].parentId;
              }
              return <option key={id} value={id}>{parts.join(" / ")}</option>;
            })}
          </Select>
        </Dialog>

        <ConfirmationDialog
          isOpen={Boolean(confirm)}
          title={confirm?.title || ""}
          message={confirm?.message || ""}
          variant={confirm?.variant || "danger"}
          confirmText={confirm?.confirmText}
          confirmTextPlaceholder={confirm?.confirmText}
          onConfirm={() => {
            const fn = confirm?.onConfirm;
            setConfirm(null);
            fn?.();
          }}
          onCancel={() => setConfirm(null)}
        />
        <TextPromptDialog
          isOpen={Boolean(prompt)}
          title={prompt?.title || ""}
          label={prompt?.label}
          allowEmpty={prompt?.allowEmpty}
          initialValue={prompt?.initialValue || ""}
          onConfirm={(value) => {
            const fn = prompt?.onConfirm;
            setPrompt(null);
            fn?.(value);
          }}
          onCancel={() => setPrompt(null)}
        />
      </div>
    </NotebookWorkspaceProvider>
  );
}
