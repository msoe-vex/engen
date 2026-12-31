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
import { Button, EmptyState, Skeleton, SkeletonLines } from "@/components/ui";
import type { TipTapNode } from "@/lib/notebook/metadata";
import { parseCollabDocName, type ProjectPhase } from "@engineering-notebook/shared";
import { collabFragment, seedCollabDoc } from "@/lib/editor/seedCollabDoc";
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
  const { orgId, notebookId, entries, notebookSummary, isArchived, refresh } = useNotebookWorkspace();
  const generation = parseCollabDocName(documentName)?.generation ?? "";
  const [status, setStatus] = useState("connecting");
  const [ydoc] = useState(() => new Y.Doc());
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  /** TipTap must not bind until Yjs has synced — otherwise an empty local fragment races the load. */
  const [synced, setSynced] = useState(false);
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  /** Stored content for a document nobody has opened yet (imported, duplicated, or from a template). */
  const seedRef = useRef<TipTapNode | null>(null);
  const [seedFailed, setSeedFailed] = useState(false);
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Seed before `editor` is set, so the mirror below never saves an empty body.
  const handleEditorInit = useCallback((next: TiptapEditor) => {
    // Outside the effect, because seeding renders node views synchronously.
    setTimeout(() => {
      if (next.isDestroyed) return;
      try {
        seedCollabDoc(ydoc, next.schema, seedRef.current);
        seedRef.current = null;
        setEditor(next);
      } catch (err) {
        console.warn("Could not load entry content", err);
        setSeedFailed(true);
      }
    });
  }, [ydoc]);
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

    void (async () => {
      const token = (await getTokenRef.current()) || "";
      if (cancelled) return;

      const authUser = peekSession()?.user as
        | { id?: string; name?: string | null; email?: string | null }
        | undefined;
      const identity = editorPresenceIdentity(authUser, getDevToken());
      const localColor = colorForId(identity.id || identity.name);

      const onReady = async () => {
        try {
          if (!collabFragment(ydoc).length) {
            seedRef.current = (await cloudApi.getEntryContent(orgId, notebookId, entryId).catch((err: { status?: number }) => {
              if (err.status === 404) return null;
              throw err;
            })) as TipTapNode | null;
          }
          if (!cancelled) setSynced(true);
        } catch (err) {
          console.warn("Could not fetch entry content", err);
          if (!cancelled) setSeedFailed(true);
        }
      };

      setSynced(false);
      p = new HocuspocusProvider({
        url: collabWsUrl(),
        name: documentName,
        document: ydoc,
        token,
        onStatus: ({ status: s }) => {
          setStatus(s);
          patchEditorChrome({ connection: mapCollabStatus(s) });
        },
        onSynced: ({ state }) => {
          if (cancelled) return;
          if (state) void onReady();
          else setSynced(false);
        },
        onAuthenticationFailed: ({ reason }) => {
          console.warn("Collab auth failed", reason);
          setStatus("disconnected");
          patchEditorChrome({ connection: "offline" });
          // Picks up a new generation if an import replaced this entry.
          refreshRef.current();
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
      if (p.synced) void onReady();
    })();

    return () => {
      cancelled = true;
      providerRef.current = null;
      p?.destroy();
      setProvider(null);
      setSynced(false);
      setEditor(null);
      lastTipTapMirrorRef.current = "";
      patchEditorChrome({ connection: null, peers: [], onReconnect: null });
    };
  }, [documentName, ydoc, orgId, notebookId, entryId]);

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
    if (!editor || !synced) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = () => {
      const meta = entriesRef.current[entryId];
      if (!meta) return;
      try {
        const doc = editor.getJSON() as TipTapNode;
        const tipTapPayload = JSON.stringify(doc);
        if (tipTapPayload !== lastTipTapMirrorRef.current) {
          lastTipTapMirrorRef.current = tipTapPayload;
          void cloudApi
            .putEntryContent(orgId, notebookId, entryId, doc, generation)
            .catch((err) => {
              console.warn("Entry TipTap mirror failed", err);
              if (err?.status === 410) refreshRef.current();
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
  }, [editor, synced, entryId, metaFingerprint, orgId, notebookId, generation]);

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

  if (seedFailed) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState title="Couldn’t load this entry" description="Its saved content is unchanged. Reload the page to try again."
          action={<Button onClick={() => window.location.reload()}>Reload</Button>} />
      </div>
    );
  }

  if (!provider || !synced) {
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
            onEditorInit={handleEditorInit}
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
