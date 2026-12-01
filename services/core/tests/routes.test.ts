import Fastify from "fastify";
import { describe, it, expect, beforeEach } from "vitest";
import type { DocumentBatchOp, DocumentData, DocumentQueryOpts, DocumentStore } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { MemoryStorage } from "../src/storage/storagePort.js";
import { createAuthGuard } from "../src/http/authPlugin.js";
import type { AuthPort, SessionUser } from "../src/auth/authPort.js";
import { registerUserRoutes } from "../src/routes/user.js";
import { registerAdminRoutes } from "../src/routes/admin.js";
import { registerOrgRoutes } from "../src/routes/org.js";
import { createNotificationPort } from "../src/notifications/notificationPort.js";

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

    await registerUserRoutes(app, createNotificationPort());
    await registerAdminRoutes(app);
    await registerOrgRoutes(app, storage, createNotificationPort());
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
});
