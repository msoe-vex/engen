"use client";

/** Entry editor publishes collaboration and save status to workspace chrome. */

export type CollabConnectionStatus = "connected" | "connecting" | "offline";

type EntrySaveState = "idle" | "saving" | "saved" | "error";

export type EditorPeer = {
  clientId: number;
  userId?: string;
  name: string;
  color: string;
};

/** Resolve identity from the same credential priority as getIdToken, without publishing a token. */
export function editorPresenceIdentity(user: { id?: string; name?: string | null; email?: string | null } | undefined, devToken: string | null) {
  if (devToken) {
    const token = devToken.trim();
    const id = token === "service-admin" ? token : token.includes("|") ? token.split("|")[0] : "";
    return { id: id || undefined, name: id || "Editor" };
  }
  return { id: user?.id || undefined, name: user?.name || user?.email || "Editor" };
}

/** Group known accounts without merging unrelated legacy sessions with matching names. */
export function uniqueEditorPeers(peers: EditorPeer[], localUserId?: string): EditorPeer[] {
  const seen = new Set<string>();
  return peers.filter((peer) => {
    if (!peer.userId) return true;
    if (peer.userId === localUserId || seen.has(peer.userId)) return false;
    seen.add(peer.userId);
    return true;
  });
}

export type EditorChromeState = {
  connection: CollabConnectionStatus | null;
  saveState: EntrySaveState | null;
  peers: EditorPeer[];
  onReconnect?: (() => void) | null;
};

type Listener = () => void;

const empty: EditorChromeState = {
  connection: null,
  saveState: null,
  peers: [],
  onReconnect: null,
};

let state: EditorChromeState = empty;
const listeners = new Set<Listener>();

export function getEditorChrome(): EditorChromeState {
  return state;
}

/** Stable snapshot for `useSyncExternalStore` SSR / server getServerSnapshot. */
export function getEditorChromeServerSnapshot(): EditorChromeState {
  return empty;
}

function emit() {
  listeners.forEach((l) => l());
}

export function patchEditorChrome(partial: Partial<EditorChromeState>) {
  state = { ...state, ...partial };
  emit();
}

export function subscribeEditorChrome(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
