import type { FastifyInstance } from "fastify";
import { profilePath, userPath, type UserGrants, type UserProfile } from "@engineering-notebook/shared";
import { getMetadataStore } from "../db/metadataStore.js";
import { omitUndefined } from "../db/sanitize.js";
import { requireServiceAdmin } from "../rbac.js";
import { getUser } from "../http/authPlugin.js";
import { getMetrics } from "../metrics/store.js";

export async function registerAdminRoutes(app: FastifyInstance) {
  app.get("/api/admin/metrics", async (request) => {
    requireServiceAdmin(getUser(request));
    const snapshot = getMetrics();
    const avgLatencyMs =
      snapshot.totalRequests === 0 ? 0 : snapshot.totalLatencyMs / snapshot.totalRequests;
    return {
      ...snapshot,
      averageLatencyMs: Number(avgLatencyMs.toFixed(2)),
    };
  });

  app.get("/api/admin/user", async (request) => {
    requireServiceAdmin(getUser(request));
    const [profileRows, authUserRows] = await Promise.all([
      getMetadataStore().query("profile", { limit: 200 }),
      getMetadataStore().query("user", { limit: 200 }),
    ]);
    const authByUid = new Map(authUserRows.map((u) => [String(u.id), u]));
    const seen = new Set<string>();
    const combined: Array<Record<string, unknown>> = [];

    for (const p of profileRows) {
      const uid = String(p.id);
      seen.add(uid);
      const authUser = authByUid.get(uid);
      combined.push({
        uid,
        email: (p.email as string | undefined) ?? (authUser?.email as string | undefined),
        displayName:
          (p.displayName as string | undefined) ??
          (authUser?.name as string | undefined),
        ...p,
      });
    }

    for (const u of authUserRows) {
      const uid = String(u.id);
      if (seen.has(uid)) continue;
      combined.push({
        uid,
        email: u.email,
        displayName: u.name,
        emailVerified: u.emailVerified,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      });
    }

    return combined;
  });

  app.get("/api/admin/user/:uid", async (request, reply) => {
    requireServiceAdmin(getUser(request));
    const { uid } = request.params as { uid: string };
    const [profile, authUser] = await Promise.all([
      getMetadataStore().get(profilePath(uid)),
      getMetadataStore().get(userPath(uid)),
    ]);
    if (!profile && !authUser) return reply.code(404).send({ error: "not found" });
    return {
      uid,
      email: (profile?.email as string | undefined) ?? (authUser?.email as string | undefined),
      displayName:
        (profile?.displayName as string | undefined) ?? (authUser?.name as string | undefined),
      ...(profile ?? {}),
    };
  });

  app.patch("/api/admin/user/:uid", async (request, reply) => {
    const caller = getUser(request);
    requireServiceAdmin(caller);
    const { uid } = request.params as { uid: string };
    const body = request.body as {
      platformRole?: "service_admin" | null;
      grants?: UserGrants;
      displayName?: string;
    };

    // Prevent self-demotion
    if (caller.uid === uid && body.platformRole === null) {
      return reply.code(400).send({ error: "Cannot demote yourself from service admin" });
    }

    const existing = ((await getMetadataStore().get(profilePath(uid))) ?? {}) as Partial<UserProfile>;
    const updated: Record<string, unknown> = {
      ...existing,
      uid,
      displayName: body.displayName ?? existing.displayName,
      updatedAt: new Date().toISOString(),
    };

    if (body.platformRole === null) {
      delete updated.platformRole;
    } else if (body.platformRole !== undefined) {
      updated.platformRole = body.platformRole;
    }

    if (body.grants !== undefined) {
      updated.grants = body.grants;
    }

    await getMetadataStore().set(profilePath(uid), updated, {
      merge: true,
    });
    return updated;
  });

  app.delete("/api/admin/user/:uid", async (request, reply) => {
    const caller = getUser(request);
    requireServiceAdmin(caller);
    const { uid } = request.params as { uid: string };

    // Prevent deleting oneself
    if (caller.uid === uid) {
      return reply.code(400).send({ error: "Cannot delete your own account" });
    }

    // Only allow user deletion in dev / non-prod environments or when DEV_ADMIN_DELETE=true
    const isDev = process.env.NODE_ENV !== "production" || process.env.DEV_ADMIN_DELETE === "true";
    if (!isDev) {
      return reply.code(403).send({ error: "User deletion is only available in development mode" });
    }

    await Promise.all([
      getMetadataStore().delete(profilePath(uid)),
      getMetadataStore().delete(userPath(uid)),
    ]);
    return { status: "deleted", uid };
  });

  app.get("/api/admin/org", async (request) => {
    requireServiceAdmin(getUser(request));
    const orgRows = await getMetadataStore().query("org", { limit: 100 });
    return Promise.all(
      orgRows.map(async (row) => {
        const orgId = String(row.id);
        const [membersCount, notebooksCount] = await Promise.all([
          getMetadataStore().count?.(`org/${orgId}/member`) ?? 0,
          getMetadataStore().count?.(`org/${orgId}/notebook`) ?? 0,
        ]).catch(() => [0, 0]);
        return {
          ...row,
          membersCount,
          notebooksCount,
        };
      })
    );
  });
}
