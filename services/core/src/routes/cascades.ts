/**
 * Shared membership / cascade helpers — single write authority for org members,
 * reverse orgMembership indexes, user/org deletes, and email uniqueness.
 */
import { randomUUID } from "node:crypto";
import {
  emailClaimPath,
  gcsKeys,
  invitePath,
  memberPath,
  membersCollection,
  notebooksCollection,
  notebookPath,
  normalizeEmail,
  orgAssetPath,
  orgMembershipPath,
  orgMembershipsCollection,
  orgPath,
  profilePath,
  teamMembersCollection,
  teamsCollection,
  teamMemberPath,
  userPath,
  type AssetMetadata,
  type OrgMember,
  type OrgRole,
  type Organization,
  type UserProfile,
} from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { omitUndefined } from "../db/sanitize.js";
import type { StoragePort } from "../storage/storagePort.js";
import { nowIso, safeDeleteObject, safeDeletePath, withoutId } from "./orgHelpers.js";

export const PROFILE_AVATAR_ID = "avatar";

const ROLE_RANK: Record<OrgRole, number> = { owner: 3, admin: 2, member: 1 };

export type OrgMembershipSummary = {
  orgId: string;
  name: string;
  slug?: string;
  role: OrgRole;
  createdAt: string;
  updatedAt: string;
};

export type HttpishError = Error & { statusCode?: number; code?: string };

function httpError(statusCode: number, message: string, code?: string): HttpishError {
  const err = new Error(message) as HttpishError;
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

export async function syncOrgMembershipIndex(
  uid: string,
  orgId: string,
  summary: Partial<OrgMembershipSummary> & { role: OrgRole }
): Promise<OrgMembershipSummary> {
  const store = getDocumentStore();
  const path = orgMembershipPath(uid, orgId);
  const existing = (await store.get(path)) as OrgMembershipSummary | null;
  const ts = nowIso();
  const next: OrgMembershipSummary = omitUndefined({
    orgId,
    name: summary.name ?? existing?.name ?? orgId,
    slug: summary.slug ?? existing?.slug,
    role: summary.role,
    createdAt: summary.createdAt ?? existing?.createdAt ?? ts,
    updatedAt: ts,
  }) as OrgMembershipSummary;
  await store.set(path, next as unknown as Record<string, unknown>);
  return next;
}

export async function clearOrgMembershipIndex(uid: string, orgId: string): Promise<void> {
  await safeDeletePath(orgMembershipPath(uid, orgId));
}

/** Copy profile default avatar bytes into a new org-scoped asset (persist-on-create). */
export async function copyProfileAvatarToOrgAsset(
  storage: StoragePort,
  orgId: string,
  uid: string
): Promise<string | undefined> {
  const store = getDocumentStore();
  const profile = (await store.get(profilePath(uid))) as UserProfile | null;
  if (!profile?.imageAssetId) return undefined;
  const srcKey = gcsKeys.profileAvatar(uid);
  const buf = await storage.getObject(srcKey);
  if (!buf || buf.byteLength === 0) return undefined;
  const id = randomUUID();
  const gcsPath = gcsKeys.orgAsset(orgId, id, "compressed");
  await storage.putObject(gcsPath, buf, "image/jpeg");
  const asset: AssetMetadata = {
    id,
    contentType: "image/jpeg",
    byteSize: buf.byteLength,
    gcsPath,
    createdBy: uid,
    createdAt: nowIso(),
    usedBy: [],
  };
  await store.set(orgAssetPath(orgId, id), omitUndefined({ ...asset }) as Record<string, unknown>);
  return id;
}

/**
 * Load profile defaults for first membership create (displayName + optional avatar copy).
 */
export async function profileDefaultsForNewMember(
  storage: StoragePort | null,
  orgId: string,
  uid: string,
  fallbackDisplayName?: string
): Promise<{ displayName?: string; imageAssetId?: string }> {
  const profile = (await getDocumentStore().get(profilePath(uid))) as UserProfile | null;
  const displayName =
    (profile?.displayName && profile.displayName.trim()) ||
    (fallbackDisplayName && fallbackDisplayName.trim()) ||
    undefined;
  let imageAssetId: string | undefined;
  if (storage && profile?.imageAssetId) {
    imageAssetId = await copyProfileAvatarToOrgAsset(storage, orgId, uid);
  }
  return omitUndefined({ displayName, imageAssetId }) as {
    displayName?: string;
    imageAssetId?: string;
  };
}

/**
 * Upsert an org member. `merge` never full-replaces an existing doc — preserves
 * title/imageAssetId/status/alumniAt/public/custom displayName unless patch sets them.
 * Role merges never demote.
 */
export async function upsertOrgMember(
  orgId: string,
  uid: string,
  patch: Partial<OrgMember> & { role?: OrgRole },
  opts: { mode: "merge" | "create"; storage?: StoragePort | null }
): Promise<OrgMember> {
  const store = getDocumentStore();
  const path = memberPath(orgId, uid);
  const existingSnap = await store.get(path);
  const existing = existingSnap
    ? (withoutId(existingSnap) as unknown as OrgMember)
    : null;

  if (opts.mode === "create" && existing) {
    return upsertOrgMember(orgId, uid, patch, { mode: "merge", storage: opts.storage });
  }

  const ts = nowIso();
  let role: OrgRole = patch.role ?? existing?.role ?? "member";
  if (existing && patch.role) {
    const currentRank = ROLE_RANK[existing.role] || 0;
    const nextRank = ROLE_RANK[patch.role] || 0;
    if (currentRank >= nextRank) role = existing.role;
    else role = patch.role;
  }

  let createDefaults: { displayName?: string; imageAssetId?: string } = {};
  if (!existing && opts.mode === "create") {
    createDefaults = await profileDefaultsForNewMember(
      opts.storage ?? null,
      orgId,
      uid,
      patch.displayName
    );
  }

  const member = omitUndefined({
    uid,
    role,
    email: patch.email !== undefined ? patch.email : existing?.email,
    // On create, profileDefaults win over session/patch fallbacks so account defaults persist.
    displayName: existing
      ? patch.displayName !== undefined
        ? patch.displayName
        : existing.displayName
      : createDefaults.displayName ?? patch.displayName,
    title: patch.title !== undefined ? patch.title : existing?.title,
    imageAssetId: existing
      ? patch.imageAssetId !== undefined
        ? patch.imageAssetId
        : existing.imageAssetId
      : createDefaults.imageAssetId ?? patch.imageAssetId,
    public: patch.public !== undefined ? patch.public : existing?.public,
    status: patch.status !== undefined ? patch.status : existing?.status,
    alumniAt: patch.alumniAt !== undefined ? patch.alumniAt : existing?.alumniAt,
    joinedAt: existing?.joinedAt ?? patch.joinedAt ?? ts,
    ...(existing && "teamIds" in existing
      ? { teamIds: (existing as OrgMember & { teamIds?: string[] }).teamIds }
      : {}),
  }) as OrgMember;

  if (existing) {
    await store.update(path, omitUndefined({ ...member }) as Record<string, unknown>);
  } else {
    await store.set(path, member as unknown as Record<string, unknown>);
  }

  const orgSnap = await store.get(orgPath(orgId));
  const org = orgSnap ? (withoutId(orgSnap) as unknown as Organization) : null;
  await syncOrgMembershipIndex(uid, orgId, {
    role: member.role,
    name: org?.name || orgId,
    slug: org?.slug,
    createdAt: member.joinedAt,
  });

  return member;
}

/** Remove org member doc + reverse index (+ team memberships for that uid in the org). */
export async function removeOrgMember(orgId: string, uid: string): Promise<void> {
  const store = getDocumentStore();
  const teams = await store.query(teamsCollection(orgId));
  for (const t of teams) {
    const teamId = String(t.id);
    await safeDeletePath(teamMemberPath(orgId, teamId, uid));
  }
  await safeDeletePath(memberPath(orgId, uid));
  await clearOrgMembershipIndex(uid, orgId);
}

/** After org rename/slug change, refresh denormalized membership summaries. */
export async function refreshOrgMembershipSummaries(
  orgId: string,
  fields: { name?: string; slug?: string }
): Promise<void> {
  if (fields.name === undefined && fields.slug === undefined) return;
  const store = getDocumentStore();
  const members = await store.query(membersCollection(orgId));
  const ts = nowIso();
  for (const doc of members) {
    const uid = String(doc.uid || doc.id);
    const path = orgMembershipPath(uid, orgId);
    const existing = (await store.get(path)) as OrgMembershipSummary | null;
    if (!existing) continue;
    await store.set(
      path,
      omitUndefined({
        ...existing,
        name: fields.name ?? existing.name,
        slug: fields.slug !== undefined ? fields.slug : existing.slug,
        updatedAt: ts,
      }) as Record<string, unknown>
    );
  }
}

/** Clear every user's reverse index for this org (call before/while deleting the org). */
export async function clearOrgMembershipIndexesForOrg(orgId: string): Promise<void> {
  const store = getDocumentStore();
  const members = await store.query(membersCollection(orgId));
  for (const doc of members) {
    const uid = String(doc.uid || doc.id);
    await clearOrgMembershipIndex(uid, orgId);
  }
}

async function scrubContributorUid(orgId: string, uid: string): Promise<void> {
  const store = getDocumentStore();
  const notebooks = await store.query(notebooksCollection(orgId));
  for (const nb of notebooks) {
    const notebookId = String(nb.id);
    const uids = Array.isArray(nb.contributorUids) ? (nb.contributorUids as string[]) : [];
    if (!uids.includes(uid)) continue;
    const next = uids.filter((u) => u !== uid);
    await store.update(notebookPath(orgId, notebookId), {
      contributorUids: next,
      updatedAt: nowIso(),
    });
  }
}

/**
 * Orgs where `uid` is the only owner — account delete must not orphan these.
 * Caller should delete or transfer ownership first.
 */
export async function listSoleOwnedOrgIds(uid: string): Promise<string[]> {
  const store = getDocumentStore();
  const memberships = await store.query(orgMembershipsCollection(uid));
  const sole: string[] = [];
  for (const m of memberships) {
    if (String(m.role) !== "owner") continue;
    const orgId = String(m.orgId || m.id);
    const owners = await store.query(membersCollection(orgId), {
      where: [{ field: "role", op: "==", value: "owner" }],
    });
    if (owners.length <= 1) sole.push(orgId);
  }
  return sole;
}

/**
 * User delete cascade (Core metadata). Better Auth sessions/accounts are deleted
 * separately by the website (`DELETE /api/account` self-service or
 * `DELETE /api/admin/users/:uid` admin) — call Core cascade first (or after), then BA delete.
 *
 * Does **not** delete organizations or their notebooks/GCS. Sole owners must
 * transfer or delete those orgs first (`listSoleOwnedOrgIds`).
 */
export async function cascadeDeleteUser(
  uid: string,
  storage?: StoragePort | null
): Promise<void> {
  const store = getDocumentStore();
  const memberships = await store.query(orgMembershipsCollection(uid));
  for (const m of memberships) {
    const orgId = String(m.orgId || m.id);
    await scrubContributorUid(orgId, uid);
    await removeOrgMember(orgId, uid);
  }

  // Invites created for this user's emails
  const profile = (await store.get(profilePath(uid))) as UserProfile | null;
  const emails = new Set<string>();
  if (profile?.email) emails.add(normalizeEmail(profile.email));
  for (const s of profile?.secondaryEmails || []) {
    if (s.email) emails.add(normalizeEmail(s.email));
  }
  if (emails.size > 0) {
    const invites = await store.query("invite");
    for (const inv of invites) {
      const email = inv.email ? normalizeEmail(String(inv.email)) : "";
      if (email && emails.has(email)) {
        await safeDeletePath(invitePath(String(inv.id)));
      }
    }
  }

  for (const email of emails) {
    await releaseEmailClaim(email, uid);
  }

  if (storage && profile?.imageAssetId) {
    await safeDeleteObject(storage, gcsKeys.profileAvatar(uid));
  }

  await safeDeletePath(profilePath(uid));
  await safeDeletePath(userPath(uid));
}

export async function assertEmailAvailable(email: string, exceptUid: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!normalized) throw httpError(400, "email required");

  const store = getDocumentStore();
  const claim = await store.get(emailClaimPath(normalized));
  if (claim && String(claim.uid) !== exceptUid) {
    throw httpError(409, "email_taken", "email_taken");
  }

  const profiles = await store.query("profile", {
    where: [{ field: "email", op: "==", value: normalized }],
  });
  for (const p of profiles) {
    if (String(p.id) !== exceptUid) {
      throw httpError(409, "email_taken", "email_taken");
    }
  }

  // Verified secondaries on other profiles (no array query — scan claims + profiles with secondaries)
  const allProfiles = await store.query("profile");
  for (const p of allProfiles) {
    if (String(p.id) === exceptUid) continue;
    const secondaries = (p.secondaryEmails || []) as Array<{
      email?: string;
      verified?: boolean;
    }>;
    for (const s of secondaries) {
      if (!s.email || !s.verified) continue;
      if (normalizeEmail(s.email) === normalized) {
        throw httpError(409, "email_taken", "email_taken");
      }
    }
  }

  const authUsers = await store.query("user", {
    where: [{ field: "email", op: "==", value: normalized }],
  });
  for (const u of authUsers) {
    if (String(u.id) !== exceptUid) {
      throw httpError(409, "email_taken", "email_taken");
    }
  }
}

export async function claimEmail(
  email: string,
  uid: string,
  kind: "primary" | "secondary"
): Promise<void> {
  await assertEmailAvailable(email, uid);
  const normalized = normalizeEmail(email);
  await getDocumentStore().set(emailClaimPath(normalized), {
    uid,
    kind,
    updatedAt: nowIso(),
  });
}

export async function releaseEmailClaim(email: string, uid: string): Promise<void> {
  const path = emailClaimPath(email);
  const existing = await getDocumentStore().get(path);
  if (existing && String(existing.uid) === uid) {
    await safeDeletePath(path);
  }
}
