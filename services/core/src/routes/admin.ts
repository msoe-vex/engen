import type { FastifyInstance } from "fastify";
import { profilePath, userPath, type UserGrants, type UserProfile } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { omitUndefined } from "../db/sanitize.js";
import { requireServiceAdmin } from "../rbac.js";
import { getUser } from "../http/authPlugin.js";
import { getMetrics } from "../metrics/store.js";
import { cascadeDeleteUser } from "./cascades.js";
import { createLoggingPort, type LoggingPort } from "../logging/loggingPort.js";

export async function registerAdminRoutes(app: FastifyInstance, logging?: LoggingPort) {
  const logs = logging ?? createLoggingPort();

  app.get("/admin/logs", async (request) => {
    requireServiceAdmin(getUser(request));
    const q = request.query as {
      service?: string;
      severity?: string;
      search?: string;
      since?: string;
      until?: string;
      limit?: string;
      pageToken?: string;
    };
    return logs.queryLogs({
      service: q.service,
      severity: q.severity,
      search: q.search,
      since: q.since,
      until: q.until,
      limit: q.limit ? Number(q.limit) : 50,
      pageToken: q.pageToken,
    });
  });

  app.get("/admin/metrics", async (request) => {
    requireServiceAdmin(getUser(request));
    const snapshot = getMetrics();
    const avgLatencyMs =
      snapshot.totalRequests === 0 ? 0 : snapshot.totalLatencyMs / snapshot.totalRequests;
    return {
      ...snapshot,
      averageLatencyMs: Number(avgLatencyMs.toFixed(2)),
    };
  });

  app.get("/admin/users", async (request) => {
    requireServiceAdmin(getUser(request));
    const q = request.query as { limit?: string; cursor?: string };
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const [profileRows, authUserRows] = await Promise.all([
      getDocumentStore().query("profile", {
        orderBy: { field: "createdAt", direction: "desc" },
        limit,
        ...(q.cursor ? { startAfter: q.cursor } : {}),
      }),
      getDocumentStore().query("user", {
        orderBy: { field: "createdAt", direction: "desc" },
        limit,
        ...(q.cursor ? { startAfter: q.cursor } : {}),
      }),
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

  app.get("/admin/users/:uid", async (request, reply) => {
    requireServiceAdmin(getUser(request));
    const { uid } = request.params as { uid: string };
    const [profile, authUser] = await Promise.all([
      getDocumentStore().get(profilePath(uid)),
      getDocumentStore().get(userPath(uid)),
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

  app.patch("/admin/users/:uid", async (request, reply) => {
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

    const existing = ((await getDocumentStore().get(profilePath(uid))) ?? {}) as Partial<UserProfile>;

    // Guard: cannot demote the last remaining service_admin
    if (body.platformRole === null && existing.platformRole === "service_admin") {
      const admins = await getDocumentStore().query("profile", {
        where: [{ field: "platformRole", op: "==", value: "service_admin" }],
      });
      if (admins.length <= 1) {
        return reply.code(400).send({ error: "Cannot demote the last service admin" });
      }
    }

    const updated: Record<string, unknown> = {
      ...existing,
      uid,
      displayName: body.displayName ?? existing.displayName,
      updatedAt: new Date().toISOString(),
    };
    // Drop store-injected id so it is not persisted as a field
    delete updated.id;

    const clearingPlatformRole = body.platformRole === null;
    if (clearingPlatformRole) {
      // Must omit the key entirely — merge:true leaves existing fields in place
      delete updated.platformRole;
    } else if (body.platformRole !== undefined) {
      updated.platformRole = body.platformRole;
    }

    if (body.grants !== undefined) {
      updated.grants = body.grants;
    }

    // Full replace when clearing platformRole so the field is actually removed;
    // merge:true cannot delete omitted keys (Firestore and in-memory stores alike).
    await getDocumentStore().set(profilePath(uid), omitUndefined(updated), {
      merge: !clearingPlatformRole,
    });
    return omitUndefined(updated);
  });

  app.delete("/admin/users/:uid", async (request, reply) => {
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

    // Cascades org members, orgMembership indexes, team memberships, contributor
    // refs, email claims, invites, then profile + Better Auth user doc.
    // Website `DELETE /api/admin/users/:uid` should delete Better Auth sessions/accounts
    // after (or before) this Core cascade — see docs/reference/schema.md.
    await cascadeDeleteUser(uid, null);
    return { status: "deleted", uid };
  });

  app.get("/admin/orgs", async (request) => {
    requireServiceAdmin(getUser(request));
    const q = request.query as { limit?: string; cursor?: string };
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const orgRows = await getDocumentStore().query("org", {
      orderBy: { field: "createdAt", direction: "desc" },
      limit,
      ...(q.cursor ? { startAfter: q.cursor } : {}),
    });
    return Promise.all(
      orgRows.map(async (row) => {
        const orgId = String(row.id);
        const [membersCount, notebooksCount] = await Promise.all([
          getDocumentStore().count?.(`org/${orgId}/member`) ?? 0,
          getDocumentStore().count?.(`org/${orgId}/notebook`) ?? 0,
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
