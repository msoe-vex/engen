import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetOfflineIdentity, readOfflineIdentity, rememberOfflineIdentity } from "@/lib/notebook/offlineIdentity";

describe("offline browser identity hint", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("stores only the account hint and removes it on sign-out", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) });
    rememberOfflineIdentity({ id: "alice", name: "Alice" });
    expect(readOfflineIdentity()).toEqual({ id: "alice", name: "Alice" });
    forgetOfflineIdentity();
    expect(readOfflineIdentity()).toBeNull();
  });
});
