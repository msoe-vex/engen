import {
  memberPath,
  type NotebookAccess,
  type NotebookSummary,
  type OrgRole,
  type PlatformRole,
} from "@engineering-notebook/shared";
import type { SessionUser } from "./auth/authPort.js";
import { getDocumentStore } from "./db/documentStore.js";

const ROLE_RANK: Record<OrgRole, number> = {
  member: 1,
  admin: 2,
  owner: 3,
};

export function isServiceAdmin(user: SessionUser): boolean {
  return user.platformRole === "service_admin";
}

/** Org admin or owner (or platform service_admin). */
export function isOrgAdminPlus(role: OrgRole, user?: SessionUser): boolean {
  if (user && isServiceAdmin(user)) return true;
  return role === "owner" || role === "admin";
}

/** Throw 403 unless caller is org admin+. */
export function assertOrgAdminPlus(
  role: OrgRole,
  user: SessionUser,
  message = "Only admins and owners can perform this action"
): void {
  if (isOrgAdminPlus(role, user)) return;
  const err = new Error(message);
  (err as Error & { statusCode: number }).statusCode = 403;
  throw err;
}

export type OrgMembership = {
  role: OrgRole;
  /**
   * Display-only People/public roster label (`active` | `alumni`).
   * Never used for ACL/RBAC — permissions are `role` (+ notebook access) only (#61 / #47 S1).
   */
  status: "active" | "alumni";
  /** Denormalized team memberships (kept in sync by org team routes) — #47 S10. */
  teamIds: string[];
};

export async function getOrgMembership(orgId: string, uid: string): Promise<OrgMembership | null> {
  const data = await getDocumentStore().get(memberPath(orgId, uid));
  if (!data) return null;
  const role = (data.role as OrgRole) ?? null;
  if (!role) return null;
  const status = data.status === "alumni" ? "alumni" : "active";
  const teamIds = Array.isArray(data.teamIds)
    ? (data.teamIds as unknown[]).map(String).filter(Boolean)
    : [];
  return { role, status, teamIds };
}

export async function getOrgRole(orgId: string, uid: string): Promise<OrgRole | null> {
  const m = await getOrgMembership(orgId, uid);
  return m?.role ?? null;
}

/**
 * Org ACL check by **role only**. Member `status` (alumni) is ignored — cosmetic label (#61).
 * Returns membership so callers can reuse denormalized `teamIds` (#47 S10).
 */
export async function requireOrgMembership(
  user: SessionUser,
  orgId: string,
  minRole: OrgRole = "member"
): Promise<OrgMembership> {
  if (isServiceAdmin(user)) {
    return { role: "owner", status: "active", teamIds: [] };
  }
  const membership = await getOrgMembership(orgId, user.uid);
  if (!membership || ROLE_RANK[membership.role] < ROLE_RANK[minRole]) {
    const err = new Error("forbidden");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
  return membership;
}

export async function requireOrgMember(
  user: SessionUser,
  orgId: string,
  minRole: OrgRole = "member"
): Promise<OrgRole> {
  const m = await requireOrgMembership(user, orgId, minRole);
  return m.role;
}

/** Org access for readers — same as `requireOrgMember` (alumni status does not restrict). */
export async function requireOrgReader(user: SessionUser, orgId: string): Promise<OrgRole> {
  return requireOrgMember(user, orgId, "member");
}

export function requireServiceAdmin(user: SessionUser): void {
  if (!isServiceAdmin(user)) {
    const err = new Error("forbidden");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
}

function normalizeAccess(access: NotebookAccess | undefined): NotebookAccess {
  return {
    mode: access?.mode === "restricted" ? "restricted" : "org",
    teamIds: access?.teamIds ?? [],
    userIds: access?.userIds ?? [],
  };
}

/** True if the user may open this notebook (owners/admins always). */
export async function canAccessNotebook(
  user: SessionUser,
  orgId: string,
  notebook: Pick<NotebookSummary, "access"> | { access?: NotebookAccess },
  orgRole?: OrgRole | null,
  preloadedTeamIds?: Set<string>
): Promise<boolean> {
  if (isServiceAdmin(user)) return true;
  const role = orgRole ?? (await getOrgRole(orgId, user.uid));
  if (!role) return false;
  if (role === "owner" || role === "admin") return true;

  const access = normalizeAccess(notebook.access);
  if (access.mode === "org") return true;

  if (access.userIds.includes(user.uid)) return true;

  if (preloadedTeamIds) {
    return access.teamIds.some((teamId) => preloadedTeamIds.has(teamId));
  }

  // #47 S10 fallback: one membership read (denormalized teamIds) instead of N team gets.
  const membership = await getOrgMembership(orgId, user.uid);
  const mine = new Set(membership?.teamIds ?? []);
  return access.teamIds.some((teamId) => mine.has(teamId));
}

export async function requireNotebookAccess(
  user: SessionUser,
  orgId: string,
  notebook: Pick<NotebookSummary, "access"> | { access?: NotebookAccess },
  _opts?: { write?: boolean }
): Promise<OrgRole> {
  // Alumni status is cosmetic — write vs read does not change org membership checks (#61).
  const membership = await requireOrgMembership(user, orgId, "member");
  const ok = await canAccessNotebook(
    user,
    orgId,
    notebook,
    membership.role,
    new Set(membership.teamIds)
  );
  if (!ok) {
    const err = new Error("forbidden");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
  return membership.role;
}

export function assertNotebookNotArchived(
  notebook: { archivedAt?: string | null }
): void {
  if (notebook.archivedAt) {
    const err = new Error("This notebook is archived and read-only");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
}

export type { PlatformRole };
