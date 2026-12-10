"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { MessageSquare } from "lucide-react";
import type { TiptapEditor } from "@/lib/types";
import { cloudApi, collabWsUrl } from "@/lib/api/api";
import { analyzeEntryContent } from "@/lib/workspace/entryQuality";
import RichTextArea from "@/components/editor/RichTextArea";
import { NotebookFormatToolbar, insertBlock } from "@/components/editor/NotebookFormatToolbar";
import { Button, Skeleton, SkeletonLines } from "@/components/ui";
import type { TipTapNode } from "@/lib/notebook/metadata";
import type { ProjectPhase } from "@engineering-notebook/shared";
import { showNotification } from "@/components/overlays/Notification";
import { getDevToken, peekSession } from "@/lib/auth/client";
import { compressImageToJpeg, convertSvgToPng } from "@/lib/utils";
import { workspaceState } from "@/lib/workspace/workspaceState";
import {
  patchEditorChrome,
  editorPresenceIdentity,
  uniqueEditorPeers,
  type CollabConnectionStatus,
} from "@/lib/workspace/editorChromeStore";
import { EntryCommentsPanel } from "@/components/notebook/EntryCommentsPanel";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { useNarrowViewport } from "@/hooks/useDevice";
import { warmOfflineApp } from "@/lib/notebook/offlineAppShell";
import { readOfflineIdentity } from "@/lib/notebook/offlineIdentity";
import { openOfflineEntry } from "@/lib/notebook/offlineEntryPersistence";
import { registerRecoveryWriter } from "@/lib/notebook/offlineSignOutCoordinator";

function mapCollabStatus(raw: string): CollabConnectionStatus {
  if (raw === "connected") return "connected";
  if (raw === "connecting") return "connecting";
  return "offline";
}

type PresenceUser = { clientId: number; userId?: string; name: string; color: string };

const PRESENCE_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
];

function colorForId(id: string | number): string {
  const s = String(id);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PRESENCE_COLORS[h % PRESENCE_COLORS.length];
}

type Props = {
  documentName: string;
  entryId: string;
  getToken: () => Promise<string | null>;
  /** Fired when TipTap JSON changes (for live LaTeX preview). */
  onDocChange?: (doc: TipTapNode) => void;
};

/**
 * Cloud entry body: full notebook TipTap schema + Hocuspocus/Yjs sync + format toolbar.
 * Metadata (title/authors/…) stays on the entry route / Firestore via Core PATCH.
 */
export function CollaborativeEntryEditor({
  documentName,
  entryId,
  getToken,
  onDocChange,
}: Props) {
  const { orgId, notebookId, entries, notebookSummary, isArchived } = useNotebookWorkspace();
  const [status, setStatus] = useState("connecting");
  const [ydoc] = useState(() => new Y.Doc());
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  /** TipTap must not bind until Yjs has synced — otherwise an empty local fragment races the load. */
  const [synced, setSynced] = useState(false);
  const [remoteSynced, setRemoteSynced] = useState(false);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [localSaveStatus, setLocalSaveStatus] = useState<"saving" | "saved" | "confirmed" | "error" | null>(null);
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  const providerRef = useRef<HocuspocusProvider | null>(null);
  const getTokenRef = useRef(getToken);
  const editorRef = useRef<TiptapEditor | null>(null);

  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);
  const lastTipTapMirrorRef = useRef("");
  const lastQueuedMirrorRef = useRef("");
  const mirrorQueueRef = useRef<Promise<void>>(Promise.resolve());
  const confirmRecoveryRef = useRef<(() => Promise<void>) | null>(null);

  const [localUser, setLocalUser] = useState<{ id?: string; name: string; color: string } | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [textColorPos, setTextColorPos] = useState({ top: 0, left: 0 });
  const [highlightPos, setHighlightPos] = useState({ top: 0, left: 0 });
  const [headingPos, setHeadingPos] = useState({ top: 0, left: 0 });
  const [gridPos, setGridPos] = useState({ top: 0, left: 0 });
  const [showTableGrid, setShowTableGrid] = useState(false);
  const toggleLinkFn = useRef<(() => void) | null>(null);
  const narrow = useNarrowViewport();

  useEffect(() => {
    let cancelled = false;
    let p: HocuspocusProvider | null = null;
    let recovery: Awaited<ReturnType<typeof openOfflineEntry>> | null = null;
    let releaseWriter: (() => void) | undefined;

    void (async () => {
      if (cancelled) return;

      const authUser = peekSession()?.user as
        | { id?: string; name?: string | null; email?: string | null }
        | undefined;
      const identity = editorPresenceIdentity(authUser, getDevToken());
      if (!identity.id && !navigator.onLine) {
        const hint = readOfflineIdentity();
        if (hint) { identity.id = hint.id; identity.name = hint.name; }
      }
      const localColor = colorForId(identity.id || identity.name);
      let shellWarmed = false;

      if (identity.id) {
        try {
          releaseWriter = await registerRecoveryWriter(identity.id, async () => {
            editorRef.current?.setEditable(false);
            if (!recovery) throw new Error("Local recovery is still starting");
            await recovery.flush();
          }, () => {
            editorRef.current?.setEditable(!isArchived);
          }, () => {
            editorRef.current?.setEditable(false);
            setRecoveryError("Signed out in another tab. Sign in again before editing.");
          }, () => setRecoveryError("Could not save local changes before sign-out. Keep this tab open."));
          if (cancelled) { releaseWriter(); return; }
          recovery = await openOfflineEntry(ydoc, identity.id, documentName, () => {
            if (!cancelled) setRecoveryError("Local recovery could not save your edits. Keep this tab open and reconnect.");
          }, (nextStatus) => {
            if (!cancelled) {
              setLocalSaveStatus(nextStatus);
              if (nextStatus === "saved") {
                setRecoveryError(null);
                if (!shellWarmed && identity.id && recovery && navigator.onLine) {
                  shellWarmed = true;
                  void warmOfflineApp(identity.id, recovery.generation, window.location.href).catch(() => {
                    shellWarmed = false;
                    if (!cancelled) setRecoveryError("Could not prepare this entry for an offline browser restart.");
                  });
                }
              }
            }
          });
          if (cancelled) { releaseWriter(); void recovery.stop(); return; }
          if (recovery.initialized) setSynced(true);
        } catch {
          releaseWriter?.();
          void recovery?.stop();
          recovery = null;
          if (!cancelled) setRecoveryError("Local recovery is unavailable. Edits may be lost if this tab closes while disconnected.");
        }
      } else {
        setRecoveryError("Local recovery is unavailable for this session. Edits may be lost if this tab closes while disconnected.");
      }
      if (cancelled) return;
      setRecoveryChecked(true);
      let durableHash: string | null = null;
      confirmRecoveryRef.current = async () => {
        const currentEditor = editorRef.current;
        if (!recovery || !currentEditor || !durableHash || !p?.synced || cancelled) return;
        if (JSON.stringify(currentEditor.getJSON()) !== lastTipTapMirrorRef.current) return;
        const snapshot = Y.encodeStateAsUpdate(ydoc);
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(snapshot)));
        const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
        if (hash === durableHash && JSON.stringify(currentEditor.getJSON()) === lastTipTapMirrorRef.current) await recovery.confirm(snapshot);
      };
      p = new HocuspocusProvider({
        url: collabWsUrl(),
        name: documentName,
        document: ydoc,
        token: async () => {
          const token = (await getTokenRef.current()) || "";
          const currentUser = peekSession()?.user as { id?: string; name?: string | null; email?: string | null } | undefined;
          if (identity.id && editorPresenceIdentity(currentUser, getDevToken()).id !== identity.id) {
            throw new Error("Sign in to the original account to sync local edits");
          }
          return token;
        },
        onStatus: ({ status: s }) => {
          setStatus(s);
          if (s !== "connected") setRemoteSynced(false);
          patchEditorChrome({ connection: mapCollabStatus(s) });
        },
        onSynced: ({ state }) => {
          if (cancelled) return;
          setRemoteSynced(Boolean(state));
          if (state) {
            recovery?.markInitialized();
            setSynced(true);
          }
        },
        onStateless: ({ payload }) => {
          try {
            const message = JSON.parse(payload) as { type?: string; sha256?: string };
            if (message.type !== "durable-snapshot" || !/^[0-9a-f]{64}$/.test(message.sha256 || "")) return;
            durableHash = message.sha256!;
            void confirmRecoveryRef.current?.().catch((error) => console.warn("Could not confirm durable recovery snapshot", error));
          } catch (error) { console.warn("Invalid collaboration status message", error); }
        },
        onAuthenticated: () => { if (!cancelled) setAuthError(null); },
        onAuthenticationFailed: ({ reason }) => {
          console.warn("Collab auth failed", reason);
          setAuthError("Collaboration authorization failed. Local edits remain on this device; sign in to the original account to retry or download recovery from Account.");
          setStatus("disconnected");
          patchEditorChrome({ connection: "offline" });
        },
        onAwarenessChange: ({ states }) => {
          const next: PresenceUser[] = [];
          for (const state of states) {
            const user = (state as { user?: { id?: string; name?: string; color?: string }; clientId?: number })
              .user;
            const clientId = Number(
              (state as { clientId?: number }).clientId ?? 0
            );
            if (!user?.name) continue;
            // Skip self when provider marks local client
            if ((state as { clientId?: number }).clientId === p?.awareness?.clientID) {
              continue;
            }
            next.push({
              clientId,
              userId: typeof user.id === "string" && user.id ? user.id : undefined,
              name: user.name,
              color: user.color || colorForId(clientId),
            });
          }
          patchEditorChrome({ peers: uniqueEditorPeers(next, identity.id) });
        },
      });
      patchEditorChrome({
        connection: "connecting",
        onReconnect: () => {
          const cur = providerRef.current;
          if (!cur) return;
          try {
            void cur.configuration.websocketProvider.connect();
          } catch (err) {
            console.warn("Collab reconnect failed", err);
          }
        },
      });

      const presence = { ...identity, color: localColor };
      p.setAwarenessField("user", presence);
      if (!cancelled) setLocalUser(presence);

      if (cancelled) {
        p.destroy();
        return;
      }
      providerRef.current = p;
      setProvider(p);
      // Provider may already be synced (cached room) before onSynced fires.
      if (p.synced) { recovery?.markInitialized(); setSynced(true); setRemoteSynced(true); }
    })();

    return () => {
      cancelled = true;
      providerRef.current = null;
      p?.destroy();
      if (recovery) {
        const pendingRecovery = recovery;
        void pendingRecovery.stop().then(() => pendingRecovery.flush()).then(() => releaseWriter?.()).catch(() => {
          showNotification("Local edits could not be saved. Keep this tab open and check browser storage.", "error");
        });
      } else {
        releaseWriter?.();
      }
      setProvider(null);
      setSynced(false);
      setRemoteSynced(false);
      setRecoveryChecked(false);
      setEditor(null);
      lastTipTapMirrorRef.current = "";
      lastQueuedMirrorRef.current = "";
      confirmRecoveryRef.current = null;
      patchEditorChrome({ connection: null, peers: [], onReconnect: null });
    };
  }, [documentName, ydoc, isArchived]);

  const entriesRef = useRef(entries);
  const phasesRef = useRef(notebookSummary?.phases);
  const onDocChangeRef = useRef(onDocChange);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    phasesRef.current = notebookSummary?.phases;
  }, [notebookSummary?.phases]);

  useEffect(() => {
    onDocChangeRef.current = onDocChange;
  }, [onDocChange]);

  const metaFingerprint = [
    entries[entryId]?.title,
    entries[entryId]?.date,
    entries[entryId]?.phase,
    entries[entryId]?.isTemplate,
    (entries[entryId]?.authors || []).join("\0"),
  ].join("|");

  const lastQualityRef = useRef("");

  useEffect(() => {
    if (!editor) return;
    const emit = () => {
      const doc = editor.getJSON() as TipTapNode;
      onDocChangeRef.current?.(doc);
    };
    emit();
    editor.on("update", emit);
    return () => {
      editor.off("update", emit);
    };
  }, [editor]);

  // Debounced quality pass + TipTap JSON mirror (compile / title-gen / GET content).
  // Collab flush persists Yjs only; TipTap GCS stays a create-time stub unless we PUT here.
  useEffect(() => {
    if (!editor || !remoteSynced) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = () => {
      const meta = entriesRef.current[entryId];
      if (!meta) return;
      try {
        const doc = editor.getJSON() as TipTapNode;
        const tipTapPayload = JSON.stringify(doc);
        if (tipTapPayload !== lastQueuedMirrorRef.current) {
          lastQueuedMirrorRef.current = tipTapPayload;
          mirrorQueueRef.current = mirrorQueueRef.current.then(async () => {
            try {
              await cloudApi.putEntryContent(orgId, notebookId, entryId, doc);
              lastTipTapMirrorRef.current = tipTapPayload;
              await confirmRecoveryRef.current?.();
            } catch (err) {
              if (lastQueuedMirrorRef.current === tipTapPayload) lastQueuedMirrorRef.current = "";
              console.warn("Entry TipTap mirror failed", err);
            }
          });
        }
        const result = analyzeEntryContent(
          entryId,
          meta,
          doc,
          (phasesRef.current as Record<string, ProjectPhase>) || {},
          Object.keys(entriesRef.current)
        );
        const payload = JSON.stringify({
          resources: result.resources,
          references: result.references,
          isValid: result.isValid,
          validationErrors: result.validationErrors,
        });
        if (payload === lastQualityRef.current) return;
        lastQualityRef.current = payload;
        void cloudApi
          .patchEntry(orgId, notebookId, entryId, {
            resources: result.resources,
            references: result.references,
            isValid: result.isValid,
            validationErrors: result.validationErrors,
          })
          // SSE entry.upserted updates the shell — do not refresh() (full reload loop).
          .catch((err) => console.warn("Entry quality patch failed", err));
      } catch (err) {
        console.warn("Entry quality analysis failed", err);
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 1200);
    };

    schedule();
    editor.on("update", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor, remoteSynced, entryId, metaFingerprint, orgId, notebookId]);

  const linkAssetToEntry = useCallback(
    async (assetId: string) => {
      const existing = entries[entryId]?.assetIds ?? [];
      if (existing.includes(assetId)) return;
      await cloudApi.patchEntry(orgId, notebookId, entryId, {
        assetIds: [...existing, assetId],
      });
      // Presence of assetIds arrives via SSE entry.upserted.
    },
    [entries, entryId, orgId, notebookId]
  );

  const uploadImageBytes = useCallback(
    async (
      bytes: Blob | Uint8Array,
      contentType: string,
      previewDataUrl: string
    ): Promise<string> => {
      const asset = await cloudApi.uploadNotebookAsset(
        orgId,
        notebookId,
        bytes,
        contentType,
        entryId
      );
      const cacheKey = `cloud:${asset.id}`;
      workspaceState.assetCache.set(cacheKey, previewDataUrl);
      await linkAssetToEntry(asset.id);
      return asset.id;
    },
    [orgId, notebookId, entryId, linkAssetToEntry]
  );

  const remapatImageNode = useCallback((oldPath: string, assetId: string, previewDataUrl: string) => {
    const ed = editorRef.current;
    if (!ed) return;
    const cacheKey = `cloud:${assetId}`;
    workspaceState.assetCache.set(cacheKey, previewDataUrl);
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name !== "image") return;
      if (node.attrs.filePath !== oldPath && node.attrs.id !== oldPath) return;
      ed.chain()
        .command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            id: assetId,
            filePath: cacheKey,
            originalFilePath: cacheKey,
            src: previewDataUrl,
          });
          return true;
        })
        .run();
    });
  }, []);

  const insertImage = useCallback(() => {
    if (!editor) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        void (async () => {
          let dataUrl = reader.result as string;
          try {
            if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
              dataUrl = await convertSvgToPng(dataUrl);
            }
            const compressed = await compressImageToJpeg(dataUrl, 1920, 0.8).catch(() => ({
              dataUrl,
            }));
            const preview = compressed.dataUrl;
            const comma = preview.indexOf(",");
            const header = preview.slice(0, comma);
            const contentType =
              /data:([^;]+)/.exec(header)?.[1] || "image/jpeg";
            const bin = atob(preview.slice(comma + 1));
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const assetId = await uploadImageBytes(bytes, contentType, preview);
            const cacheKey = `cloud:${assetId}`;
            insertBlock(editor, {
              type: "image",
              attrs: {
                id: assetId,
                src: preview,
                alt: "",
                title: "",
                filePath: cacheKey,
                originalFilePath: cacheKey,
              },
            });
          } catch (err) {
            const message =
              err instanceof Error ? err.message : "Image upload failed.";
            console.warn("Cloud asset upload failed; image not inserted", err);
            showNotification(message, "error");
          }
        })();
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }, [editor, uploadImageBytes]);

  if (!provider || !synced) {
    if (recoveryChecked && typeof navigator !== "undefined" && !navigator.onLine && !synced) {
      return <div className="flex h-full items-center justify-center p-6 text-sm text-nb-on-surface-variant" role="status">This entry is not available offline yet. Reconnect to open it for the first time.</div>;
    }
    return (
      <div
        className="flex h-full min-h-0 flex-col text-nb-on-surface"
        aria-busy
        aria-label={
          provider && !synced
            ? "Syncing entry content"
            : "Connecting to collaboration"
        }
      >
        <div className="shrink-0 border-b border-nb-outline-variant/20 bg-nb-surface px-3 py-2">
          <Skeleton className="h-8 w-full max-w-xl" />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-hidden p-4 md:p-8">
          <Skeleton className="h-5 w-1/3 max-w-xs" />
          <SkeletonLines lines={10} className="max-w-2xl" />
          <span className="sr-only">
            Connecting to collaboration… ({status}
            {provider && !synced ? ", syncing" : ""})
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden text-nb-on-surface">
      {!recoveryError && localSaveStatus && <div role="status" className="shrink-0 px-3 py-1 text-xs text-nb-on-surface-variant">{localSaveStatus === "saving" ? "Saving on this device…" : localSaveStatus === "saved" ? "Saved on this device; server durability not confirmed" : localSaveStatus === "confirmed" ? "Saved on this device and server" : "Could not save on this device"}</div>}
      {authError && <div role="alert" className="shrink-0 bg-amber-100 px-3 py-2 text-sm text-amber-950">{authError}</div>}
      {recoveryError && <div role="alert" className="shrink-0 bg-amber-100 px-3 py-2 text-sm text-amber-950">{recoveryError}</div>}
      {editor && !isArchived && (
        <div className="z-20 flex min-w-0 shrink-0 items-stretch overflow-hidden border-b border-nb-outline-variant/20 bg-nb-surface">
          <div className="min-w-0 flex-1 overflow-hidden">
            <NotebookFormatToolbar
              editor={editor}
              activeMenu={activeMenu}
              setActiveMenu={setActiveMenu}
              textColorPos={textColorPos}
              setTextColorPos={setTextColorPos}
              highlightPos={highlightPos}
              setHighlightPos={setHighlightPos}
              headingPos={headingPos}
              setHeadingPos={setHeadingPos}
              gridPos={gridPos}
              setGridPos={setGridPos}
              showTableGrid={showTableGrid}
              setShowTableGrid={setShowTableGrid}
              insertImage={insertImage}
              toggleLinkFn={toggleLinkFn}
            />
          </div>
          <div className="flex shrink-0 items-center border-l border-nb-outline-variant/20 px-2">
            <Button
              size="sm"
              variant={commentsOpen ? "secondary" : "ghost"}
              title="Comments"
              onClick={() => setCommentsOpen((v) => !v)}
            >
              <MessageSquare size={14} />
            </Button>
          </div>
        </div>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto custom-scrollbar">
          <RichTextArea
            key={documentName}
            filename={entryId}
            entryId={entryId}
            editable={!isArchived}
            collaborationDoc={ydoc}
            collaborationProvider={provider}
            collaborationUser={localUser || undefined}
            onEditorInit={setEditor}
            onImageUpload={(path) => {
              void (async () => {
                try {
                  const dataUrl = workspaceState.assetCache.get(path);
                  if (!dataUrl?.startsWith("data:")) return;
                  const comma = dataUrl.indexOf(",");
                  const header = dataUrl.slice(0, comma);
                  const contentType =
                    /data:([^;]+)/.exec(header)?.[1] || "application/octet-stream";
                  const bin = atob(dataUrl.slice(comma + 1));
                  const bytes = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                  const assetId = await uploadImageBytes(bytes, contentType, dataUrl);
                  remapatImageNode(path, assetId, dataUrl);
                } catch (err) {
                  const message =
                    err instanceof Error ? err.message : "Image upload failed.";
                  console.warn("Cloud asset upload failed for drag/drop image", err);
                  showNotification(message, "error");
                }
              })();
            }}
            onToggleLink={(fn) => {
              toggleLinkFn.current = fn;
            }}
          />
        </div>
        {commentsOpen && narrow && (
          <button
            type="button"
            className="absolute inset-0 z-20 bg-black/40 md:hidden"
            aria-label="Close comments"
            onClick={() => setCommentsOpen(false)}
          />
        )}
        <EntryCommentsPanel
          entryId={entryId}
          editor={editor}
          open={commentsOpen}
          onClose={() => setCommentsOpen(false)}
          onRequestOpen={() => setCommentsOpen(true)}
          narrow={narrow}
        />
      </div>
    </div>
  );
}
