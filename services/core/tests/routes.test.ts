import Fastify from "fastify";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { DocumentBatchOp, DocumentData, DocumentQueryOpts, DocumentStore } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { MemoryStorage } from "../src/storage/storagePort.js";
import { createAuthGuard } from "../src/http/authPlugin.js";
import type { AuthPort, SessionUser } from "../src/auth/authPort.js";
import { registerUserRoutes } from "../src/routes/user.js";
import { registerAdminRoutes } from "../src/routes/admin.js";
import { registerOrgRoutes } from "../src/routes/org.js";
import { registerJudgeUserRoutes } from "../src/routes/judge.js";
import { subscribeNotebookEvents } from "../src/realtime/notebookEvents.js";
import { createNotificationPort } from "../src/notifications/notificationPort.js";
import { createUnsubscribeToken, getEmailPreferences, registerUnsubscribeRoutes, setEmailPreference } from "../src/notifications/emailPreferences.js";
import { resolveNotificationTemplate } from "../src/notifications/templates.js";
import { entryPatchSchema } from "../src/http/validate.js";

class MemoryDocStore implements DocumentStore {
  docs = new Map<string, DocumentData>();

  async get(path: string): Promise<DocumentData | null> {
    const d = this.docs.get(path);
    return d ? { ...d } : null;
  }
  async set(path: string, data: DocumentData, opts?: { merge?: boolean }) {
    const prev = opts?.merge ? this.docs.get(path) ?? {} : {};
    this.docs.set(path, { ...prev, ...data });
  }
  async update(path: string, data: DocumentData) {
    const prev = this.docs.get(path) ?? {};
    this.docs.set(path, { ...prev, ...data });
  }
  async delete(path: string) {
    this.docs.delete(path);
  }
  async query(collectionPath: string, opts?: DocumentQueryOpts): Promise<DocumentData[]> {
    const prefix = `${collectionPath}/`;
    const out: DocumentData[] = [];
    for (const [k, v] of this.docs.entries()) {
      if (!k.startsWith(prefix)) continue;
      const id = k.slice(prefix.length);
      if (id.includes("/")) continue;
      let match = true;
      for (const w of opts?.where ?? []) {
        if (w.op === "==" && v[w.field] !== w.value) match = false;
      }
      if (match) out.push({ id, ...v });
    }
    return opts?.limit ? out.slice(0, opts.limit) : out;
  }
  async count(collectionPath: string): Promise<number> {
    return (await this.query(collectionPath)).length;
  }
  async batch(ops: DocumentBatchOp[]) {
    for (const op of ops) {
      if (op.op === "delete") this.docs.delete(op.path);
      else if (op.op === "set") await this.set(op.path, op.data, { merge: op.merge });
      else if (op.op === "update") await this.update(op.path, op.data);
    }
  }
}

function makeAuth(users: Record<string, SessionUser>): AuthPort {
  return {
    async verifySession(token: string) {
      const u = users[token];
      if (!u) throw new Error("Unauthorized");
      return u;
    },
  };
}

describe("Core API routes", () => {
  it("validates entry resource maps and rejects oversized asset lists", () => {
    expect(entryPatchSchema.safeParse({ resources: { reference: { label: "manual" } } }).success).toBe(true);
    expect(entryPatchSchema.safeParse({ resources: [] }).success).toBe(false);
    expect(entryPatchSchema.safeParse({ assetIds: Array.from({ length: 501 }, (_, i) => `a${i}`) }).success).toBe(false);
  });
  let store: MemoryDocStore;
  let storage: MemoryStorage;
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    store = new MemoryDocStore();
    storage = new MemoryStorage();
    setDocumentStore(store);

    app = Fastify();
    const auth = makeAuth({
      "user-tok": { uid: "u1", email: "u1@example.com", displayName: "User One", grants: {}, emailVerified: true },
      "admin-tok": { uid: "a1", email: "a1@example.com", displayName: "Admin", platformRole: "service_admin", grants: {}, emailVerified: true },
    });
    const requireAuth = createAuthGuard(auth);
    app.addHook("preHandler", requireAuth);

    await registerUserRoutes(app, createNotificationPort(), storage);
    await registerAdminRoutes(app, undefined, storage);
    await registerOrgRoutes(app, storage, createNotificationPort());
    await registerJudgeUserRoutes(app, storage);
  });

  it("persists email preferences and unsubscribes an address only with a valid signed token", async () => {
    const headers = { authorization: "Bearer user-tok" };
    const initial = await app.inject({ method: "GET", url: "/user/me/email-preferences", headers });
    expect(initial.json()).toEqual({ orgInvites: true, commentMentions: true });
    expect((await app.inject({ method: "PATCH", url: "/user/me/email-preferences", headers, payload: { orgInvites: "false" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/user/me/email-preferences", headers, payload: { commentMentions: false } })).json().commentMentions).toBe(false);
    const publicApp = Fastify();
    await registerUnsubscribeRoutes(publicApp);
    const token = createUnsubscribeToken("u1@example.com", "orgInvites");
    expect((await publicApp.inject({ method: "GET", url: `/email/unsubscribe?token=${token}` })).statusCode).toBe(200);
    expect((await getEmailPreferences("u1@example.com")).orgInvites).toBe(true);
    expect((await publicApp.inject({ method: "POST", url: `/email/unsubscribe?token=${token}x` })).statusCode).toBe(400);
    expect((await publicApp.inject({ method: "POST", url: `/email/unsubscribe?token=${token}` })).statusCode).toBe(200);
    expect((await getEmailPreferences("U1@example.com"))).toEqual({ orgInvites: false, commentMentions: false });
    const optional = resolveNotificationTemplate("comment_mention", { unsubscribeUrl: "https://example.com/unsubscribe?token=abc" });
    expect(optional.text).toContain("https://example.com/unsubscribe?token=abc");
    expect(optional.html).toContain("Email preferences / unsubscribe");
    expect(resolveNotificationTemplate("two_factor_otp", { unsubscribeUrl: "https://example.com" }).text).not.toContain("unsubscribe");
    await publicApp.close();
  });

  it("restricts asset takedowns to service admins and records the removal", async () => {
    await store.set("org/o1/notebook/n1/asset/a1", { gcsPath: "asset/file", gcsPathOriginal: "asset/original" });
    await storage.putObject("asset/file", "content");
    await storage.putObject("asset/original", "original");
    const payload = { orgId: "o1", notebookId: "n1", assetId: "a1", reason: "Copyright report 123" };
    const denied = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer user-tok" }, payload });
    expect(denied.statusCode).toBe(403);
    expect(await storage.exists("asset/file")).toBe(true);
    const response = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload });
    expect(response.statusCode).toBe(200);
    expect(await store.get("org/o1/notebook/n1/asset/a1")).toBeNull();
    expect(await storage.exists("asset/file")).toBe(false);
    expect(await storage.exists("asset/original")).toBe(false);
    expect(await store.get(`assetTakedown/${response.json().auditId}`)).toMatchObject({ actorUid: "a1", status: "completed", reason: payload.reason });
    await store.set("profile/u2", { uid: "u2", displayName: "Person", imageAssetId: "avatar" });
    await storage.putObject("profile/u2/avatar", "image");
    const avatar = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload: { uid: "u2", reason: "Copyright report 124" } });
    expect(avatar.statusCode).toBe(200);
    expect(await storage.exists("profile/u2/avatar")).toBe(false);
    expect(await store.get("profile/u2")).toEqual({ uid: "u2", displayName: "Person" });
    await store.set("org/o1/asset/a2", { gcsPath: "asset/failure" });
    const deletion = vi.spyOn(storage, "deleteObject").mockRejectedValueOnce(new Error("storage failure"));
    const failed = await app.inject({ method: "POST", url: "/admin/asset-takedowns", headers: { authorization: "Bearer admin-tok" }, payload: { orgId: "o1", assetId: "a2", reason: "Copyright report 125" } });
    expect(failed.statusCode).toBe(500);
    expect(await store.get("org/o1/asset/a2")).not.toBeNull();
    expect((await store.query("assetTakedown")).find((row) => row.assetId === "a2")?.status).toBe("failed");
    deletion.mockRestore();
  });

  it("honors invite opt-outs even for recipients without accounts", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const headers = { authorization: "Bearer user-tok" };
      const payload = { email: "invitee@example.com", role: "member" };
      expect((await app.inject({ method: "POST", url: "/org/o1/invites", headers, payload })).statusCode).toBe(200);
      expect(log.mock.calls.some((args) => String(args[0]).includes("template=org_invite"))).toBe(true);
      log.mockClear();
      await setEmailPreference(payload.email, "orgInvites", false);
      expect((await app.inject({ method: "POST", url: "/org/o1/invites", headers, payload })).statusCode).toBe(200);
      expect(log.mock.calls.some((args) => String(args[0]).includes("template=org_invite"))).toBe(false);
    } finally { log.mockRestore(); }
  });

  it("invalidates references to trashed phases, restores them, and requires Trash before purge", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    const phase = { name: "Design", description: "", iconName: "Shapes", color: "#000000", order: 0 };
    await store.set("org/o1/notebook/n1", { name: "Notebook", phases: { p1: phase } });
    await store.set("org/o1/notebook/n1/entry/e1", { title: "Entry", authors: ["u1"], date: "2026-01-01", phase: "p1", isValid: true });
    const headers = { authorization: "Bearer user-tok" };
    const base = "/org/o1/notebook/n1";
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1/permanent`, headers })).statusCode).toBe(409);
    expect((await app.inject({ method: "PATCH", url: base, headers, payload: { phases: {} } })).statusCode).toBe(409);
    expect((await app.inject({ method: "PATCH", url: base, headers, payload: { phases: { p1: { ...phase, deletedAt: "2026-01-01" } } } })).statusCode).toBe(409);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1`, headers })).statusCode).toBe(200);
    expect((await store.get("org/o1/notebook/n1/entry/e1"))?.isValid).toBe(false);
    expect((await app.inject({ method: "POST", url: `${base}/phases/p1/restore`, headers })).statusCode).toBe(200);
    expect((await store.get("org/o1/notebook/n1/entry/e1"))?.isValid).toBe(true);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1`, headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `${base}/phases/p1/permanent`, headers })).statusCode).toBe(200);
    const entry = await store.get("org/o1/notebook/n1/entry/e1");
    expect(entry?.phase).toBe("p1");
    expect(entry?.isValid).toBe(false);
  });

  it("requires Trash before permanently deleting supported objects and allows restore", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    const headers = { authorization: "Bearer user-tok" };
    const base = "/org/o1/notebook/n1";
    const objects = [
      { path: "entry/e1", doc: "org/o1/notebook/n1/entry/e1", data: { title: "Entry" } },
      { path: "rubric/r1", doc: "org/o1/notebook/n1/rubric/r1", data: { name: "Rubric", status: "ready" } },
      { path: "judgments/g1", doc: "org/o1/notebook/n1/judgment/g1", data: { status: "completed" } },
      { path: "exports/p1", doc: "org/o1/notebook/n1/compileExport/p1", data: { createdAt: "2026-01-01", label: "PDF" } },
    ];
    for (const object of objects) {
      await store.set(object.doc, object.data);
      if (object.path === "exports/p1") {
        await storage.putObject("org/o1/notebook/n1/export/p1.pdf", Buffer.from("pdf"), "application/pdf");
        expect((await app.inject({ method: "GET", url: `${base}/exports/p1/pdf`, headers })).statusCode).toBe(200);
      }
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}/permanent`, headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).statusCode).toBe(200);
      expect((await store.get(object.doc))?.deletedAt).toBeTruthy();
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).json()).toMatchObject({ alreadyTrashed: true });
      if (object.path === "judgments/g1") {
        expect((await app.inject({ method: "GET", url: `${base}/judgments`, headers })).json()).toHaveLength(0);
        expect((await app.inject({ method: "GET", url: `${base}/judgments?trashed=1`, headers })).json()).toHaveLength(1);
      }
      if (object.path === "exports/p1") {
        expect((await app.inject({ method: "GET", url: `${base}/exports`, headers })).json().exports).toHaveLength(0);
        expect((await app.inject({ method: "GET", url: `${base}/exports?trashed=1`, headers })).json().exports).toHaveLength(1);
        expect((await app.inject({ method: "GET", url: `${base}/exports/p1/url`, headers })).statusCode).toBe(404);
      }
      expect((await app.inject({ method: "POST", url: `${base}/${object.path}/restore`, headers })).statusCode).toBe(200);
      expect((await store.get(object.doc))?.deletedAt).toBeNull();
      if (object.path === "exports/p1") expect((await app.inject({ method: "GET", url: `${base}/exports/p1/pdf`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "DELETE", url: `${base}/${object.path}/permanent`, headers })).statusCode).toBe(200);
      expect(await store.get(object.doc)).toBeNull();
      if (object.path === "exports/p1") expect(await storage.getObject("org/o1/notebook/n1/export/p1.pdf")).toBeNull();
    }
    await store.set("org/o1/notebook/n1/judgment/running", { status: "running" });
    expect((await app.inject({ method: "DELETE", url: `${base}/judgments/running`, headers })).statusCode).toBe(409);
    await store.set("org/o1/notebook/n1/member/legacy", { name: "Legacy contributor" });
    expect((await app.inject({ method: "DELETE", url: `${base}/members/legacy/permanent`, headers })).statusCode).toBe(409);
  });

  it("keeps a trashed publication record when storage deletion fails", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/compileExport/p1", { deletedAt: "2026-01-01T00:00:00Z" });
    vi.spyOn(storage, "deleteObject").mockRejectedValueOnce(new Error("storage unavailable"));
    const result = await app.inject({ method: "DELETE", url: "/org/o1/notebook/n1/exports/p1/permanent", headers: { authorization: "Bearer user-tok" } });
    expect(result.statusCode).toBe(500);
    expect(await store.get("org/o1/notebook/n1/compileExport/p1")).toBeTruthy();
  });

  it("broadcasts rubric Trash and restore changes to the active notebook", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.set("org/o1/notebook/n1", { name: "Notebook" });
    await store.set("org/o1/notebook/n1/rubric/r1", { name: "Rubric", status: "ready" });
    const write = vi.fn();
    const unsubscribe = subscribeNotebookEvents("o1", "n1", { write, writableEnded: false } as unknown as Parameters<typeof subscribeNotebookEvents>[2]);
    try {
      const headers = { authorization: "Bearer user-tok" };
      expect((await app.inject({ method: "DELETE", url: "/org/o1/notebook/n1/rubric/r1", headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: "/org/o1/notebook/n1/rubric/r1/restore", headers })).statusCode).toBe(200);
      expect(write.mock.calls.filter(([chunk]) => String(chunk).includes("event: rubrics.changed"))).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });

  it("allows members to leave only themselves and protects the last owner", async () => {
    await store.set("org/o1", { name: "Org" });
    await store.set("org/o1/member/u1", { uid: "u1", role: "member" });
    await store.set("org/o1/member/owner", { uid: "owner", role: "owner" });
    await store.set("profile/u1/orgMembership/o1", { orgId: "o1", role: "member" });
    const headers = { authorization: "Bearer user-tok" };
    const forbidden = await app.inject({ method: "DELETE", url: "/org/o1/members/owner", headers });
    expect(forbidden.statusCode).toBe(403);
    const leave = await app.inject({ method: "DELETE", url: "/org/o1/members/u1", headers });
    expect(leave.statusCode).toBe(200);
    expect(await store.get("org/o1/member/u1")).toBeNull();
    expect(await store.get("profile/u1/orgMembership/o1")).toBeNull();
    await store.set("org/o1/member/u1", { uid: "u1", role: "owner" });
    await store.delete("org/o1/member/owner");
    const lastOwner = await app.inject({ method: "DELETE", url: "/org/o1/members/u1", headers });
    expect(lastOwner.statusCode).toBe(400);
    expect(await store.get("org/o1/member/u1")).toBeTruthy();
  });

  it("POST /user/me/bootstrap creates profile/{uid} without touching user/{uid}", async () => {
    await store.set("user/u1", { id: "u1", email: "u1@example.com", name: "BetterAuth Name" });

    const res = await app.inject({
      method: "POST",
      url: "/user/me/bootstrap",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ uid: "u1", email: "u1@example.com" });
    expect(await store.get("profile/u1")).toBeTruthy();
    expect(await store.get("user/u1")).toMatchObject({ name: "BetterAuth Name" });
  });

  it("enforces service_admin on /admin/orgs and allows paginated admin access", async () => {
    await store.set("org/o1", { name: "Org 1", createdAt: "2026-01-01T00:00:00Z" });

    const forbidden = await app.inject({
      method: "GET",
      url: "/admin/orgs",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(forbidden.statusCode).toBe(403);

    const ok = await app.inject({
      method: "GET",
      url: "/admin/orgs?limit=10",
      headers: { authorization: "Bearer admin-tok" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toHaveLength(1);
    expect(ok.json()[0]).toMatchObject({ id: "o1", name: "Org 1" });
  });

  it("PATCH /admin/users/:uid demotes service_admin and clears platformRole", async () => {
    await store.set("profile/a1", {
      uid: "a1",
      email: "a1@example.com",
      platformRole: "service_admin",
      grants: {},
    });
    await store.set("profile/a2", {
      uid: "a2",
      email: "a2@example.com",
      platformRole: "service_admin",
      grants: { platformAi: true },
    });

    const selfDemote = await app.inject({
      method: "PATCH",
      url: "/admin/users/a1",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(selfDemote.statusCode).toBe(400);
    expect(selfDemote.json().error).toMatch(/yourself/i);

    const demote = await app.inject({
      method: "PATCH",
      url: "/admin/users/a2",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(demote.statusCode).toBe(200);
    expect(demote.json().platformRole).toBeUndefined();
    const a2 = await store.get("profile/a2");
    expect(a2?.platformRole).toBeUndefined();
    expect(a2?.email).toBe("a2@example.com");
    expect(a2?.grants).toEqual({ platformAi: true });
  });

  it("PATCH /admin/users/:uid refuses demoting the last service_admin", async () => {
    await store.set("profile/only-admin", {
      uid: "only-admin",
      email: "only@example.com",
      platformRole: "service_admin",
      grants: {},
    });

    const res = await app.inject({
      method: "PATCH",
      url: "/admin/users/only-admin",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: null },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/last service admin/i);
    expect((await store.get("profile/only-admin"))?.platformRole).toBe("service_admin");
  });

  it("PATCH /admin/users/:uid promotes a user to service_admin", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
    });

    const res = await app.inject({
      method: "PATCH",
      url: "/admin/users/u1",
      headers: { authorization: "Bearer admin-tok" },
      payload: { platformRole: "service_admin" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().platformRole).toBe("service_admin");
    expect((await store.get("profile/u1"))?.platformRole).toBe("service_admin");
  });

  it("GET /org returns user orgs from profile/{uid}/orgMembership", async () => {
    await store.set("profile/u1/orgMembership/o1", { orgId: "o1", name: "Robotics", role: "owner" });

    const res = await app.inject({
      method: "GET",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(res.json()[0]).toMatchObject({ id: "o1", name: "Robotics", role: "owner" });
  });

  it("POST /org writes orgMembership and team member add/remove syncs member.teamIds", async () => {
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "VEX Robotics", slug: "vex-robotics" },
    });
    expect(createOrg.statusCode).toBe(200);
    const orgId = createOrg.json().id as string;

    const listOrgs = await app.inject({
      method: "GET",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(listOrgs.statusCode).toBe(200);
    expect(listOrgs.json()).toHaveLength(1);
    expect(listOrgs.json()[0]).toMatchObject({ id: orgId, name: "VEX Robotics", role: "owner" });

    const createTeam = await app.inject({
      method: "POST",
      url: `/org/${orgId}/teams`,
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "Build Team" },
    });
    expect(createTeam.statusCode).toBe(200);
    const teamId = createTeam.json().id as string;

    const addTeamMember = await app.inject({
      method: "PUT",
      url: `/org/${orgId}/teams/${teamId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(addTeamMember.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({ teamIds: [teamId] });

    const rmTeamMember = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}/teams/${teamId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(rmTeamMember.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({ teamIds: [] });
  });

  it("invite re-accept merges member fields and never demotes role", async () => {
    await store.set("org/o1", { name: "Org", slug: "org", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/o1/member/u1", {
      uid: "u1",
      role: "admin",
      displayName: "Custom Name",
      title: "Captain",
      imageAssetId: "img1",
      status: "alumni",
      alumniAt: "2026-02-01T00:00:00Z",
      public: false,
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/o1", {
      orgId: "o1",
      name: "Org",
      slug: "org",
      role: "admin",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("invite/inv1", {
      id: "inv1",
      orgId: "o1",
      role: "member",
      status: "pending",
      createdBy: "a1",
      createdAt: "2026-03-01T00:00:00Z",
      expiresAt: "2099-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "POST",
      url: "/invites/inv1/accept",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    const member = await store.get("org/o1/member/u1");
    expect(member).toMatchObject({
      role: "admin",
      displayName: "Custom Name",
      title: "Captain",
      imageAssetId: "img1",
      status: "alumni",
      alumniAt: "2026-02-01T00:00:00Z",
      public: false,
    });
  });

  it("DELETE member and DELETE org clear reverse orgMembership indexes", async () => {
    await store.set("profile/a1", {
      uid: "a1",
      email: "a1@example.com",
      platformRole: "service_admin",
      grants: {},
    });
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "Cascade Org" },
    });
    const orgId = createOrg.json().id as string;
    await store.set(`org/${orgId}/member/u2`, {
      uid: "u2",
      role: "member",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set(`profile/u2/orgMembership/${orgId}`, {
      orgId,
      name: "Cascade Org",
      role: "member",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const rm = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}/members/u2`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(rm.statusCode).toBe(200);
    expect(await store.get(`org/${orgId}/member/u2`)).toBeNull();
    expect(await store.get(`profile/u2/orgMembership/${orgId}`)).toBeNull();

    const delOrg = await app.inject({
      method: "DELETE",
      url: `/org/${orgId}`,
      headers: { authorization: "Bearer user-tok" },
    });
    expect(delOrg.statusCode).toBe(200);
    expect(await store.get(`profile/u1/orgMembership/${orgId}`)).toBeNull();
  });

  it("PATCH org name refreshes membership summaries", async () => {
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "Old Name" },
    });
    const orgId = createOrg.json().id as string;
    const patch = await app.inject({
      method: "PATCH",
      url: `/org/${orgId}`,
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "New Name" },
    });
    expect(patch.statusCode).toBe(200);
    expect(await store.get(`profile/u1/orgMembership/${orgId}`)).toMatchObject({
      name: "New Name",
      role: "owner",
    });
  });

  it("DELETE /admin/users cascades memberships", async () => {
    process.env.DEV_ADMIN_DELETE = "true";
    await store.set("profile/u1", { uid: "u1", email: "u1@example.com", grants: {} });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/o9", { name: "Z", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/o9/member/u1", { uid: "u1", role: "member", joinedAt: "2026-01-01T00:00:00Z" });
    await store.set("profile/u1/orgMembership/o9", {
      orgId: "o9",
      name: "Z",
      role: "member",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "DELETE",
      url: "/admin/users/u1",
      headers: { authorization: "Bearer admin-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(await store.get("org/o9/member/u1")).toBeNull();
    expect(await store.get("profile/u1/orgMembership/o9")).toBeNull();
    expect(await store.get("profile/u1")).toBeNull();
    expect(await store.get("user/u1")).toBeNull();
  });

  it("DELETE /user/me refuses sole org owners (#48 P1)", async () => {
    await store.set("profile/u1", { uid: "u1", email: "u1@example.com", grants: {} });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/owned", { name: "Mine", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/owned/member/u1", {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/owned", {
      orgId: "owned",
      name: "Mine",
      role: "owner",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });

    const res = await app.inject({
      method: "DELETE",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: "sole_owner", orgIds: ["owned"] });
    expect(await store.get("profile/u1")).toBeTruthy();
  });

  it("DELETE /user/me cascades when not a sole owner (#48 P1)", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
      imageAssetId: "avatar",
    });
    await store.set("user/u1", { id: "u1", email: "u1@example.com" });
    await store.set("org/shared", { name: "Shared", createdAt: "2026-01-01T00:00:00Z" });
    await store.set("org/shared/member/u1", {
      uid: "u1",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("org/shared/member/u2", {
      uid: "u2",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("profile/u1/orgMembership/shared", {
      orgId: "shared",
      name: "Shared",
      role: "owner",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await store.set("emailClaim/u1@example.com", { uid: "u1", kind: "primary" });

    const res = await app.inject({
      method: "DELETE",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "deleted", uid: "u1" });
    expect(await store.get("org/shared/member/u1")).toBeNull();
    expect(await store.get("org/shared/member/u2")).toBeTruthy();
    expect(await store.get("profile/u1")).toBeNull();
    expect(await store.get("user/u1")).toBeNull();
    expect(await store.get("emailClaim/u1@example.com")).toBeNull();
  });

  it("POST secondary-emails rejects another account primary/verified secondary", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      grants: {},
      secondaryEmails: [],
    });
    await store.set("profile/other", {
      uid: "other",
      email: "taken@example.com",
      grants: {},
      secondaryEmails: [{ email: "alt@example.com", verified: true, addedAt: "2026-01-01T00:00:00Z" }],
    });

    const primaryClash = await app.inject({
      method: "POST",
      url: "/user/me/secondary-emails",
      headers: { authorization: "Bearer user-tok" },
      payload: { email: "taken@example.com" },
    });
    expect(primaryClash.statusCode).toBe(409);
    expect(primaryClash.json().error).toBe("email_taken");

    const secondaryClash = await app.inject({
      method: "POST",
      url: "/user/me/secondary-emails",
      headers: { authorization: "Bearer user-tok" },
      payload: { email: "alt@example.com" },
    });
    expect(secondaryClash.statusCode).toBe(409);
  });

  it("new membership persists profile displayName defaults; account rename does not clobber override", async () => {
    await store.set("profile/u1", {
      uid: "u1",
      email: "u1@example.com",
      displayName: "Profile Default",
      grants: {},
    });
    const createOrg = await app.inject({
      method: "POST",
      url: "/org",
      headers: { authorization: "Bearer user-tok" },
      payload: { name: "Identity Org" },
    });
    const orgId = createOrg.json().id as string;
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({
      displayName: "Profile Default",
      role: "owner",
    });

    await app.inject({
      method: "PATCH",
      url: `/org/${orgId}/members/u1`,
      headers: { authorization: "Bearer user-tok" },
      payload: { displayName: "Org Override" },
    });
    await app.inject({
      method: "PATCH",
      url: "/user/me",
      headers: { authorization: "Bearer user-tok" },
      payload: { displayName: "New Profile Name" },
    });
    expect(await store.get(`org/${orgId}/member/u1`)).toMatchObject({
      displayName: "Org Override",
    });
    expect(await store.get("profile/u1")).toMatchObject({
      displayName: "New Profile Name",
    });
  });
});
