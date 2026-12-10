import { describe, expect, it, vi } from "vitest";
import { editorPresenceIdentity, uniqueEditorPeers, type EditorPeer } from "../src/lib/workspace/editorChromeStore";
import { resolveMemberImages } from "../src/components/notebook/EditorPresence";

const api = vi.hoisted(() => ({ getOrgAssetUrl: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ cloudApi: api }));

const peer = (clientId: number, userId?: string): EditorPeer => ({ clientId, userId, name: "Alex", color: "#2563eb" });

describe("editor presence", () => {
  it("groups sessions by user and excludes the current user's other tabs", () => {
    const peers = [peer(1, "local"), peer(2, "other"), peer(3, "other"), peer(4, "third")];
    expect(uniqueEditorPeers(peers, "local").map((item) => item.clientId)).toEqual([2, 4]);
  });

  it("keeps sessions without an account ID separate even when their names match", () => {
    expect(uniqueEditorPeers([peer(1), peer(2), peer(3, "other")]).map((item) => item.clientId)).toEqual([1, 2, 3]);
  });

  it("uses dev-token user IDs to hide own tabs and deduplicate local users", () => {
    const self = editorPresenceIdentity(undefined, "service-admin");
    expect(self).toEqual({ id: "service-admin", name: "service-admin" });
    const other = editorPresenceIdentity(undefined, "dev-user|dev@example.com");
    expect(other).toEqual({ id: "dev-user", name: "dev-user" });
    expect(uniqueEditorPeers([peer(1, self.id), peer(2, other.id), peer(3, other.id)], self.id).map((item) => item.clientId)).toEqual([2]);
  });

  it("uses the active credential and never publishes an opaque dev token", () => {
    const session = { id: "session-user", name: "User" };
    expect(editorPresenceIdentity(session, null)).toEqual({ id: "session-user", name: "User" });
    expect(editorPresenceIdentity(session, "service-admin").id).toBe("service-admin");
    expect(editorPresenceIdentity(session, "opaque-secret")).toEqual({ id: undefined, name: "Editor" });
    expect(editorPresenceIdentity(undefined, null)).toEqual({ id: undefined, name: "Editor" });
  });

  it("resolves only present members' images and tolerates inaccessible assets", async () => {
    api.getOrgAssetUrl.mockImplementation(async (_org, asset) => {
      if (asset === "missing") throw new Error("unavailable");
      return { url: `https://example.test/${asset}` };
    });
    const images = await resolveMemberImages("org", [
      { uid: "a", role: "member", imageAssetId: "photo" },
      { uid: "b", role: "member", imageAssetId: "missing" },
      { uid: "c", role: "member", imageAssetId: "unused" },
      { uid: "d", role: "member" },
    ], ["a", "b", "d"]);
    expect(images).toEqual({ a: "https://example.test/photo" });
    expect(api.getOrgAssetUrl).toHaveBeenCalledTimes(2);
  });
});
