import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  NOTEBOOK_SCHEMA_VERSION,
  defaultNotebookAccess,
  memberPath,
  membersCollection,
  orgMembershipPath,
  orgMembershipsCollection,
  notebooksCollection,
  notebookPath,
  notebookMemberPath,
  notebookMembersCollection,
  orgPath,
  orgSlugPath,
  publicNotebookKeyPath,
  publicNotebookKeysCollection,
  userPath,
  invitePath,
  donorsCollection,
  projectsCollection,
  eventsCollection,
  socialLinksCollection,
  entriesCollection,
  entryPath,
  entryCommentPath,
  entryCommentsCollection,
  assetsCollection,
  assetPath,
  orgAssetsCollection,
  orgAssetPath,
  judgmentsCollection,
  rubricsCollection,
  jobsCollection,
  notebookShareLinksCollection,
  teamPath,
  teamsCollection,
  teamMemberPath,
  teamMembersCollection,
  gcsKeys,
  mergeMetadataValidationErrors,
  profilePath,
  resolveMemberIdentity,
  validateEntryMetadataFields,
  type Organization,
  type OrgMember,
  type OrgRole,
  type UserProfile,
  type NotebookSummary,
  type NotebookAccess,
  type Team,
  type TeamMembership,
  type EntryMetadata,
  type EntryComment,
  type AssetMetadata,
  type Invite,
  type InviteStatus,
  type NotebookFolder,
  compileExportPath,
  compileExportsCollection,
} from "@engineering-notebook/shared";
import { getDocumentStore, type DocumentBatchOp } from "../db/documentStore.js";
import {
  deleteCompileExport,
  recordCompileExport,
  recordCompilePreview,
  saveCurrentPreviewAsVersion,
  resolveExportPdfKey,
} from "../compile/recordCompileExport.js";
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  updateShareLink,
} from "../compile/shareLinks.js";
import { omitUndefined } from "../db/sanitize.js";
import {
  requireOrgMember,
  requireOrgReader,
  requireNotebookAccess,
  canAccessNotebook,
  isServiceAdmin,
  assertNotebookNotArchived,
  requireServiceAdmin,
} from "../rbac.js";

import { getUser } from "../http/authPlugin.js";
import { createUnsubscribeToken, getEmailPreferences } from "../notifications/emailPreferences.js";
import type { StoragePort } from "../storage/storagePort.js";
import { publishNotebookEvent, subscribeNotebookEvents } from "../realtime/notebookEvents.js";
import { createJobDispatch } from "../jobs/createJobDispatch.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import {
  limitInviteSend,
  rateLimitReply,
} from "../http/rateLimit.js";
import {
  inviteCreateSchema,
  memberCreateSchema,
  memberPatchSchema,
  nameSchema,
  orgPatchSchema,
} from "../http/validate.js";
import type { NotificationPort } from "../notifications/notificationPort.js";

import {
  store, nowIso, withoutId, deleteCollectionDocs, safeDeletePath, safeDeleteObject,
  purgeNotebookStorage, syncAssetUsedBy, assertNotebookAccess, assertNotebookWritable,
  generateUniqueOrgSlug, normalizeOrgSlug, RESERVED_SLUGS, resolveInviteStatus,
} from "./orgHelpers.js";
import {
  clearOrgMembershipIndexesForOrg,
  refreshOrgMembershipSummaries,
  removeOrgMember,
  syncOrgMembershipIndex,
  upsertOrgMember,
} from "./cascades.js";

export async function registerOrgsRoutes(app: FastifyInstance, storage: StoragePort, notifications: NotificationPort) {

  app.get("/org", async (request) => {
    const user = getUser(request);
    if (isServiceAdmin(user)) {
      const rows = await store().query("org", { limit: 100 });
      return rows.map((d) => ({
        id: String(d.id),
        ...withoutId(d),
      }));
    }
    const memberships = await store().query(orgMembershipsCollection(user.uid));
    return memberships.map((m) => ({
      id: String(m.orgId || m.id),
      ...withoutId(m),
    }));
  });

  app.post("/org", { schema: { body: { ...nameSchema, required: ["name"] } } }, async (request, reply) => {
    const user = getUser(request);
    requireServiceAdmin(user);
    const body = request.body as { name?: string };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name required" });

    const id = randomUUID();
    const ts = nowIso();
    const slug = await generateUniqueOrgSlug(name, store());
    const org: Organization = {
      id,
      name,
      slug,
      createdBy: user.uid,
      createdAt: ts,
      updatedAt: ts,
    };
    await store().set(orgPath(id), org as unknown as Record<string, unknown>);
    await store().set(orgSlugPath(slug), { orgId: id, updatedAt: ts });
    await upsertOrgMember(
      id,
      user.uid,
      {
        role: "owner",
        email: user.email,
        displayName: user.displayName,
        joinedAt: ts,
      },
      { mode: "create", storage }
    );
    return org;
  });

  app.get("/org/:orgId", async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgReader(user, orgId);
    const snap = await store().get(orgPath(orgId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const member = await store().get(memberPath(orgId, user.uid));
    const m = member as OrgMember | null;
    const effectiveRole = isServiceAdmin(user) ? "owner" : (m?.role ?? null);
    return {
      id: orgId,
      ...withoutId(snap),
      role: effectiveRole,
      memberStatus: m?.status === "alumni" ? "alumni" : "active",
    };
  });

  app.patch("/org/:orgId", { schema: { body: orgPatchSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId, "admin");
    const body = request.body as {
      name?: string;
      slug?: string;
      publicPage?: Organization["publicPage"];
    };
    const path = orgPath(orgId);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const existing = withoutId(snap) as unknown as Organization;
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) return reply.code(400).send({ error: "name required" });
      patch.name = name;
    }
    if (body.publicPage !== undefined) patch.publicPage = body.publicPage;
    if (body.slug !== undefined) {
      const slug = normalizeOrgSlug(body.slug);
      if (!slug) return reply.code(400).send({ error: "invalid slug" });
      if (RESERVED_SLUGS.has(slug)) return reply.code(400).send({ error: "slug reserved" });
      if (slug !== existing.slug) {
        const taken = await store().get(orgSlugPath(slug));
        if (taken && (taken as { orgId?: string }).orgId !== orgId) {
          return reply.code(409).send({ error: "slug_taken" });
        }
        if (existing.slug) {
          await safeDeletePath(orgSlugPath(existing.slug));
        }
        await store().set(orgSlugPath(slug), { orgId, updatedAt: nowIso() });
        patch.slug = slug;
      }
    }
    if (Object.keys(patch).length <= 1 && body.name === undefined && body.slug === undefined && body.publicPage === undefined) {
      return reply.code(400).send({ error: "no fields to update" });
    }
    await store().update(path, omitUndefined(patch));
    if (patch.name !== undefined || patch.slug !== undefined) {
      await refreshOrgMembershipSummaries(orgId, {
        name: typeof patch.name === "string" ? patch.name : undefined,
        slug: typeof patch.slug === "string" ? patch.slug : undefined,
      });
    }
    const { id: _ignoreId, ...existingRest } = existing as Organization & { id?: string };
    return { id: orgId, ...existingRest, ...patch };
  });

  app.delete("/org/:orgId", async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId, "owner");
    const path = orgPath(orgId);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });

    const notebooks = await store().query(notebooksCollection(orgId));
    for (const nb of notebooks) {
      const nbId = String(nb.id);
      await purgeNotebookStorage(storage, orgId, nbId);
      await store().delete(notebookPath(orgId, nbId));
    }
    const teams = await store().query(teamsCollection(orgId));
    for (const t of teams) {
      const teamId = String(t.id);
      await deleteCollectionDocs(teamMembersCollection(orgId, teamId));
      await store().delete(teamPath(orgId, teamId));
    }
    await clearOrgMembershipIndexesForOrg(orgId);
    await deleteCollectionDocs(membersCollection(orgId));

    // Org catalogs + legacy publicMembers + notebook public keys
    for (const coll of [
      donorsCollection(orgId),
      projectsCollection(orgId),
      eventsCollection(orgId),
      socialLinksCollection(orgId),
      publicNotebookKeysCollection(orgId),
    ]) {
      await deleteCollectionDocs(coll);
    }

    // Org-scoped assets (avatars / CMS media)
    const orgAssets = await store().query(orgAssetsCollection(orgId));
    for (const a of orgAssets) {
      const asset = withoutId(a) as unknown as AssetMetadata;
      await safeDeleteObject(storage, asset.gcsPath);
      await safeDeleteObject(storage, asset.gcsPathOriginal);
      await store().delete(orgAssetPath(orgId, String(a.id)));
    }

    const orgData = withoutId(snap) as unknown as Organization;
    if (orgData.slug) {
      await safeDeletePath(orgSlugPath(orgData.slug));
    }
    const invites = await store().query("invite", {
      where: [{ field: "orgId", op: "==", value: orgId }],
    });
    if (invites.length > 0) {
      await store().batch(
        invites.map((inv) => ({ op: "delete" as const, path: invitePath(String(inv.id)) }))
      );
    }
    await store().delete(path);
    return { ok: true };
  });

  // ── Teams ──────────────────────────────────────────────────────────────

  app.get("/org/:orgId/teams", async (request) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId);
    return store().query(teamsCollection(orgId));
  });

  app.post("/org/:orgId/teams", { schema: { body: { ...nameSchema, required: ["name"] } } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId, "admin");
    const body = request.body as { name?: string };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name required" });
    const id = randomUUID();
    const ts = nowIso();
    const team: Team = {
      id,
      orgId,
      name,
      createdBy: user.uid,
      createdAt: ts,
      updatedAt: ts,
    };
    await store().set(teamPath(orgId, id), omitUndefined({ ...team }));
    return team;
  });

  app.get("/org/:orgId/teams/:teamId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, teamId } = request.params as { orgId: string; teamId: string };
    await requireOrgMember(user, orgId);
    const snap = await store().get(teamPath(orgId, teamId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    return { id: teamId, ...withoutId(snap) };
  });

  app.patch("/org/:orgId/teams/:teamId", { schema: { body: nameSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, teamId } = request.params as { orgId: string; teamId: string };
    await requireOrgMember(user, orgId, "admin");
    const body = request.body as { name?: string };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name required" });
    const path = teamPath(orgId, teamId);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const patch = { name, updatedAt: nowIso() };
    await store().update(path, patch);
    return { id: teamId, ...withoutId(snap), ...patch };
  });

  app.delete("/org/:orgId/teams/:teamId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, teamId } = request.params as { orgId: string; teamId: string };
    await requireOrgMember(user, orgId, "admin");
    const path = teamPath(orgId, teamId);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });
    await deleteCollectionDocs(teamMembersCollection(orgId, teamId));
    await store().delete(path);
    return { ok: true };
  });

  app.get("/org/:orgId/teams/:teamId/members", async (request) => {
    const user = getUser(request);
    const { orgId, teamId } = request.params as { orgId: string; teamId: string };
    await requireOrgMember(user, orgId);
    const rows = await store().query(teamMembersCollection(orgId, teamId));
    return rows.map((d) => withoutId(d));
  });

  app.put("/org/:orgId/teams/:teamId/members/:uid", async (request, reply) => {
    const user = getUser(request);
    const { orgId, teamId, uid } = request.params as {
      orgId: string;
      teamId: string;
      uid: string;
    };
    await requireOrgMember(user, orgId, "admin");
    const teamSnap = await store().get(teamPath(orgId, teamId));
    if (!teamSnap) return reply.code(404).send({ error: "team not found" });
    const orgMember = await store().get(memberPath(orgId, uid));
    if (!orgMember) {
      return reply.code(400).send({ error: "user must be an org member first" });
    }
    const membership: TeamMembership = { uid, joinedAt: nowIso() };
    await store().set(
      teamMemberPath(orgId, teamId, uid),
      membership as unknown as Record<string, unknown>
    );
    const prevTeamIds = Array.isArray(orgMember.teamIds) ? (orgMember.teamIds as string[]) : [];
    if (!prevTeamIds.includes(teamId)) {
      await store().update(memberPath(orgId, uid), {
        teamIds: [...prevTeamIds, teamId],
      });
    }
    return membership;
  });

  app.delete("/org/:orgId/teams/:teamId/members/:uid", async (request, reply) => {
    const user = getUser(request);
    const { orgId, teamId, uid } = request.params as {
      orgId: string;
      teamId: string;
      uid: string;
    };
    await requireOrgMember(user, orgId, "admin");
    const path = teamMemberPath(orgId, teamId, uid);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });
    await store().delete(path);
    const orgMember = await store().get(memberPath(orgId, uid));
    if (orgMember && Array.isArray(orgMember.teamIds)) {
      await store().update(memberPath(orgId, uid), {
        teamIds: (orgMember.teamIds as string[]).filter((id) => id !== teamId),
      });
    }
    return { ok: true };
  });

  app.get("/org/:orgId/members", async (request) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgReader(user, orgId);
    const rows = await store().query(membersCollection(orgId));
    const members = rows.map((d) => withoutId(d) as unknown as OrgMember);
    // Legacy/unset rows: resolve displayName from profile (read-time only; do not persist).
    await Promise.all(
      members.map(async (m) => {
        if (m.displayName && m.imageAssetId) return;
        try {
          const profile = (await store().get(profilePath(m.uid))) as UserProfile | null;
          const resolved = resolveMemberIdentity(m, profile);
          if (!m.displayName) m.displayName = resolved.displayName;
          (m as OrgMember & { useProfileAvatar?: boolean }).useProfileAvatar =
            resolved.useProfileAvatar;
        } catch {
          // ignore
        }
      })
    );
    return members;
  });

  async function countOrgOwners(orgId: string): Promise<number> {
    const rows = await store().query(membersCollection(orgId), {
      where: [{ field: "role", op: "==", value: "owner" }],
    });
    return rows.length;
  }

  app.post("/org/:orgId/members", { schema: { body: memberCreateSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    const callerRole = await requireOrgMember(user, orgId, "admin");
    const body = request.body as { uid?: string; email?: string; role?: OrgRole };
    if (!body.uid) return reply.code(400).send({ error: "uid required" });
    const role: OrgRole = body.role ?? "member";
    if (role === "owner" && callerRole !== "owner" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "only owners can assign owner role" });
    }
    const member = await upsertOrgMember(
      orgId,
      body.uid,
      {
        role,
        email: body.email,
        joinedAt: nowIso(),
      },
      { mode: "create", storage }
    );
    return member;
  });

  app.patch("/org/:orgId/members/:uid", { schema: { body: memberPatchSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, uid } = request.params as { orgId: string; uid: string };
    const body = request.body as {
      role?: OrgRole;
      status?: "active" | "alumni";
      imageAssetId?: string | null;
      displayName?: string;
      title?: string | null;
      public?: boolean | null;
    };
    const isSelfProfileOnly =
      user.uid === uid &&
      body.role === undefined &&
      body.status === undefined &&
      body.public === undefined;
    const callerRole = await requireOrgMember(
      user,
      orgId,
      isSelfProfileOnly ? "member" : "admin"
    );
    const path = memberPath(orgId, uid);
    const snap = await store().get(path);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const targetMember = withoutId(snap) as unknown as OrgMember;
    const patch: Record<string, unknown> = {};

    if (body.role !== undefined) {
      if (!["owner", "admin", "member"].includes(body.role)) {
        return reply.code(400).send({ error: "invalid role" });
      }
      if (body.role === "owner" && callerRole !== "owner" && !isServiceAdmin(user)) {
        return reply.code(403).send({ error: "only owners can promote members to owner" });
      }
      if (targetMember.role === "owner" && body.role !== "owner") {
        if (callerRole !== "owner" && !isServiceAdmin(user)) {
          return reply.code(403).send({ error: "only owners can demote an owner" });
        }
        const numOwners = await countOrgOwners(orgId);
        if (numOwners <= 1) {
          return reply.code(400).send({ error: "cannot demote the last owner of an organization" });
        }
      }
      patch.role = body.role;
    }

    if (body.status !== undefined) {
      if (body.status !== "active" && body.status !== "alumni") {
        return reply.code(400).send({ error: "invalid status" });
      }
      patch.status = body.status;
      patch.alumniAt = body.status === "alumni" ? nowIso() : null;
    }
    if (body.imageAssetId !== undefined) {
      patch.imageAssetId = body.imageAssetId || null;
    }
    if (body.displayName !== undefined) {
      patch.displayName = body.displayName.trim() || null;
    }
    if (body.title !== undefined) {
      patch.title = body.title?.trim() || null;
    }
    if (body.public !== undefined) {
      patch.public = body.public === false ? false : true;
    }
    if (Object.keys(patch).length === 0) {
      return reply.code(400).send({ error: "no fields to update" });
    }

    await store().update(path, omitUndefined(patch));
    if (patch.role !== undefined) {
      const orgSnap = await store().get(orgPath(orgId));
      const orgData = orgSnap ? (withoutId(orgSnap) as unknown as Organization) : null;
      await syncOrgMembershipIndex(uid, orgId, {
        role: patch.role as OrgRole,
        name: orgData?.name || orgId,
        slug: orgData?.slug,
      });
    }
    return { ...targetMember, ...patch };
  });

  app.delete("/org/:orgId/members/:uid", async (request, reply) => {
    const user = getUser(request);
    const { orgId, uid } = request.params as { orgId: string; uid: string };
    const callerRole = await requireOrgMember(user, orgId, user.uid === uid ? "member" : "admin");
    const snap = await store().get(memberPath(orgId, uid));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const targetMember = withoutId(snap) as unknown as OrgMember;

    if (targetMember.role === "owner") {
      if (callerRole !== "owner" && !isServiceAdmin(user)) {
        return reply.code(403).send({ error: "only owners can remove an owner" });
      }
      const numOwners = await countOrgOwners(orgId);
      if (numOwners <= 1) {
        return reply.code(400).send({ error: "cannot remove the last owner of an organization" });
      }
    }

    await removeOrgMember(orgId, uid);
    return { ok: true };
  });

  app.post("/org/:orgId/invites", { schema: { body: inviteCreateSchema }, preValidation: async (request) => {
    if (request.body === undefined) request.body = {};
    const body = request.body;
    if (body && typeof body === "object" && "expiresInDays" in body && typeof body.expiresInDays === "string" && body.expiresInDays.trim()) {
      body.expiresInDays = Number(body.expiresInDays);
    }
  } }, async (request, reply) => {
    const user = getUser(request);
    const limited = limitInviteSend(user.uid);
    if (!limited.ok) return rateLimitReply(reply, limited);
    const { orgId } = request.params as { orgId: string };
    const callerRole = await requireOrgMember(user, orgId, "admin");
    const body = request.body as { email?: string; role?: OrgRole; expiresInDays?: number };
    const role: OrgRole = body.role === "owner" || body.role === "admin" ? body.role : "member";
    if (role === "owner" && callerRole !== "owner" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "only owners can create owner invites" });
    }
    const id = randomUUID();
    const ttlDays = Math.min(
      90,
      Math.max(1, Number(body.expiresInDays) || Number(process.env.INVITE_TTL_DAYS) || 14)
    );
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
    const invite: Invite = {
      id,
      orgId,
      email: body.email ? body.email.trim().toLowerCase() : undefined,
      role,
      status: "pending",
      createdBy: user.uid,
      createdAt: nowIso(),
      expiresAt,
    };
    await store().set(invitePath(id), omitUndefined({ ...invite }) as Record<string, unknown>);
    const acceptPath = `/?invite=${id}`;
    if (invite.email) {
      const site = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
      try {
        if ((await getEmailPreferences(invite.email)).orgInvites) {
          const unsubscribeUrl = `${site}/unsubscribe#token=${await createUnsubscribeToken(invite.email, "orgInvites")}`;
          await notifications.send({
            to: invite.email,
            template: "org_invite",
            data: { orgId, role: invite.role, acceptPath, siteUrl: site, unsubscribeUrl },
          });
        }
      } catch (err) {
        request.log.warn({ err }, "invite email send failed");
      }
    }
    return { ...invite, acceptPath };
  });

  app.get("/org/:orgId/invites", async (request) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId, "admin");
    const snap = await store().query("invite", { where: [{ field: "orgId", op: "==", value: orgId }] });
    return snap.map((d) => {
      const invite = { id: String(d.id), ...withoutId(d) } as Invite;
      return { ...invite, status: resolveInviteStatus(invite) };
    });
  });

  app.delete("/org/:orgId/invites/:inviteId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, inviteId } = request.params as { orgId: string; inviteId: string };
    await requireOrgMember(user, orgId, "admin");
    const refPath = invitePath(inviteId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const invite = withoutId(snap) as Invite;
    if (invite.orgId !== orgId) return reply.code(404).send({ error: "not found" });
    const status = resolveInviteStatus(invite);
    if (status === "accepted") {
      return reply.code(400).send({ error: "cannot_revoke_accepted" });
    }
    if (status === "revoked") return { ok: true, status: "revoked" as const };
    const ts = nowIso();
    await store().update(refPath, {
      status: "revoked",
      revokedAt: ts,
    } as Record<string, unknown>);
    return { ok: true, status: "revoked" as const };
  });

  app.get("/invites/:inviteId", async (request, reply) => {
    getUser(request);
    const { inviteId } = request.params as { inviteId: string };
    const snap = await store().get(invitePath(inviteId));
    if (!snap) return reply.code(404).send({ error: "Invite not found" });
    const invite = withoutId(snap) as Invite;
    const status = resolveInviteStatus(invite);
    if (status === "revoked") {
      return reply.code(400).send({ error: "Invite has been revoked" });
    }
    if (invite.expiresAt && Date.parse(invite.expiresAt) < Date.now()) {
      return reply.code(400).send({ error: "Invite has expired" });
    }
    const orgSnap = await store().get(orgPath(invite.orgId));
    const org = orgSnap ? (withoutId(orgSnap) as { name?: string; logoAssetId?: string }) : null;
    return {
      id: inviteId,
      orgId: invite.orgId,
      orgName: org?.name || invite.orgId,
      orgLogoAssetId: org?.logoAssetId || (org as { publicPage?: { logoAssetId?: string } } | null)?.publicPage?.logoAssetId || null,
      orgLogoUrl: (org?.logoAssetId || (org as { publicPage?: { logoAssetId?: string } } | null)?.publicPage?.logoAssetId)
        ? await storage.getSignedUrl(
            gcsKeys.orgAsset(
              invite.orgId,
              (org?.logoAssetId || (org as { publicPage?: { logoAssetId?: string } } | null)?.publicPage?.logoAssetId)!,
              "compressed"
            ),
            "read"
          )
        : null,
      role: invite.role,
      email: invite.email ?? null,
      expiresAt: invite.expiresAt ?? null,
    };
  });

  app.post("/invites/:inviteId/accept", async (request, reply) => {
    const user = getUser(request);
    const { inviteId } = request.params as { inviteId: string };
    const snap = await store().get(invitePath(inviteId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const invite = withoutId(snap) as Invite;
    const status = resolveInviteStatus(invite);
    if (status === "revoked") {
      return reply.code(400).send({ error: "invite revoked" });
    }
    if (invite.expiresAt && Date.parse(invite.expiresAt) < Date.now()) {
      return reply.code(400).send({ error: "invite expired" });
    }
    const inviteEmail = (invite.email || "").trim().toLowerCase();
    const userEmail = (user.email || "").trim().toLowerCase();
    // Only check email if the invite was specifically restricted to an email
    if (inviteEmail) {
      const profile = (await store().get(userPath(user.uid))) as
        | { secondaryEmails?: Array<{ email?: string; verified?: boolean }> }
        | undefined;
      const verifiedSecondaries = new Set(
        (profile?.secondaryEmails || [])
          .filter((e) => e.verified && e.email)
          .map((e) => String(e.email).trim().toLowerCase())
      );
      const matchesPrimary = Boolean(userEmail && inviteEmail === userEmail);
      const matchesSecondary = verifiedSecondaries.has(inviteEmail);
      if (!matchesPrimary && !matchesSecondary) {
        return reply.code(403).send({ error: "invite email does not match signed-in user" });
      }
      if (matchesPrimary && user.emailVerified === false && !isServiceAdmin(user)) {
        return reply.code(403).send({
          error: "email_not_verified",
          message: "You must verify your email address before accepting this invite.",
        });
      }
    }
    const existingSnap = await store().get(memberPath(invite.orgId, user.uid));
    // Merge-on-accept: preserve title/image/status/alumniAt/public/custom displayName;
    // never demote role. New members get profile displayName as a starting default.
    const member = existingSnap
      ? await upsertOrgMember(
          invite.orgId,
          user.uid,
          {
            role: invite.role,
            email: user.email ?? invite.email,
          },
          { mode: "merge", storage }
        )
      : await upsertOrgMember(
          invite.orgId,
          user.uid,
          {
            role: invite.role,
            email: user.email ?? invite.email,
            displayName: user.displayName,
            joinedAt: nowIso(),
          },
          { mode: "create", storage }
        );
    return { orgId: invite.orgId, member };
  });

}
