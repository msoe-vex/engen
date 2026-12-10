const KEY = "engen-offline-account";

/** A browser-profile hint, not authentication. Explicit sign-out removes it. */
export function readOfflineIdentity(): { id: string; name: string } | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "null") as { id?: unknown; name?: unknown } | null;
    if (typeof value?.id !== "string" || !value.id) return null;
    return { id: value.id, name: typeof value.name === "string" ? value.name : "Offline user" };
  } catch { return null; }
}
export function rememberOfflineIdentity(identity: { id: string; name: string }) {
  try { localStorage.setItem(KEY, JSON.stringify(identity)); } catch { /* local recovery will be unavailable */ }
}
export function forgetOfflineIdentity() {
  try { localStorage.removeItem(KEY); } catch { /* browser storage may be unavailable */ }
}
