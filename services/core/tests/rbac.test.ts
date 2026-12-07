import { describe, it, expect, beforeEach } from "vitest";
import type { DocumentData, DocumentStore, DocumentQueryOpts } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import {
  isServiceAdmin,
  isOrgAdminPlus,
  assertOrgAdminPlus,
  requireOrgMember,
  requireNotebookAccess,
} from "../src/rbac.js";
import type { SessionUser } from "../src/auth/authPort.js";
import {
  limitCompileOrJudgeJob,
  resetRateLimitBucketsForTests,
} from "../src/http/rateLimit.js";

class MemoryDocumentStore implements DocumentStore {
  private docs = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (transaction: import("../src/db/documentStore.js").DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }

  async count(collectionPath: string): Promise<number> {
    let count = 0;
    for (const key of this.docs.keys()) {
      if (key.startsWith(collectionPath)) count++;
    }
    return count;
  }

  async get(path: string): Promise<DocumentData | null> {
    const doc = this.docs.get(path);
    return doc ? { ...doc } : null;
  }

  async set(path: string, data: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void> {
    if (opts?.merge && this.docs.has(path)) {
      this.docs.set(path, { ...this.docs.get(path)!, ...data, id: path.split("/").pop()! });
    } else {
      this.docs.set(path, { ...data, id: path.split("/").pop()! });
    }
  }

  async update(path: string, data: Record<string, unknown>): Promise<void> {
    if (!this.docs.has(path)) throw new Error(`Document ${path} not found`);
    this.docs.set(path, { ...this.docs.get(path)!, ...data });
  }

  async delete(path: string): Promise<void> {
    this.docs.delete(path);
  }

  async query(collectionPath: string, _opts?: DocumentQueryOpts): Promise<DocumentData[]> {
    const res: DocumentData[] = [];
    for (const [k, v] of this.docs.entries()) {
      if (k.startsWith(collectionPath)) {
        res.push({ ...v });
      }
    }
    return res;
  }

  async batch(): Promise<void> {
    // no-op for memory store
  }
}

describe("Core RBAC & Permission Enforcement", () => {
  let memoryStore: MemoryDocumentStore;

  const normalUser: SessionUser = { uid: "user-123", email: "user@example.com" };
  const adminUser: SessionUser = { uid: "admin-456", email: "admin@example.com" };
  const serviceAdminUser: SessionUser = {
    uid: "service-admin-999",
    email: "super@example.com",
    platformRole: "service_admin",
  };

  beforeEach(() => {
    memoryStore = new MemoryDocumentStore();
    setDocumentStore(memoryStore);
    resetRateLimitBucketsForTests();
  });

  it("identifies service_admin correctly", () => {
    expect(isServiceAdmin(serviceAdminUser)).toBe(true);
    expect(isServiceAdmin(normalUser)).toBe(false);
  });

  it("service_admin bypasses org membership checks", async () => {
    const role = await requireOrgMember(serviceAdminUser, "org-xyz", "owner");
    expect(role).toBe("owner");
  });

  it("rejects non-members with forbidden error", async () => {
    await expect(requireOrgMember(normalUser, "org-xyz", "member")).rejects.toThrow("forbidden");
  });

  it("enforces role hierarchy (member < admin < owner)", async () => {
    await memoryStore.set("org/org-xyz/member/user-123", { role: "member", status: "active" });

    // Member can access member-level
    const role = await requireOrgMember(normalUser, "org-xyz", "member");
    expect(role).toBe("member");

    // Member cannot access admin-level
    await expect(requireOrgMember(normalUser, "org-xyz", "admin")).rejects.toThrow("forbidden");

    // Upgrade to admin
    await memoryStore.set("org/org-xyz/member/user-123", { role: "admin", status: "active" });
    const adminRole = await requireOrgMember(normalUser, "org-xyz", "admin");
    expect(adminRole).toBe("admin");
  });

  it("treats alumni as cosmetic — role ACL unchanged (#61 / #47 S1)", async () => {
    await memoryStore.set("org/org-xyz/member/user-123", { role: "admin", status: "alumni" });

    const role = await requireOrgMember(normalUser, "org-xyz", "admin");
    expect(role).toBe("admin");

    const openNotebook = {
      access: { mode: "org" as const, teamIds: [], userIds: [] },
    };
    await expect(
      requireNotebookAccess(normalUser, "org-xyz", openNotebook, { write: true })
    ).resolves.toBe("admin");
  });

  it("assertOrgAdminPlus matches #46 settings gate", () => {
    expect(isOrgAdminPlus("member")).toBe(false);
    expect(isOrgAdminPlus("admin")).toBe(true);
    expect(isOrgAdminPlus("owner")).toBe(true);
    expect(isOrgAdminPlus("member", serviceAdminUser)).toBe(true);
    expect(() => assertOrgAdminPlus("member", normalUser)).toThrow(/Only admins/);
    expect(() => assertOrgAdminPlus("admin", normalUser)).not.toThrow();
  });

  it("rate-limits compile/judge: member 1/5m, admin+ 1/m (#46)", () => {
    expect(limitCompileOrJudgeJob("u1", { adminPlus: false }).ok).toBe(true);
    const secondMember = limitCompileOrJudgeJob("u1", { adminPlus: false });
    expect(secondMember.ok).toBe(false);

    expect(limitCompileOrJudgeJob("admin-1", { adminPlus: true }).ok).toBe(true);
    const secondAdmin = limitCompileOrJudgeJob("admin-1", { adminPlus: true });
    expect(secondAdmin.ok).toBe(false);
  });

  it("enforces notebook access permissions", async () => {
    await memoryStore.set("org/org-1/member/user-123", { role: "member", status: "active" });

    const openNotebook = {
      id: "nb-1",
      orgId: "org-1",
      name: "Open Notebook",
      createdAt: "2026-01-01",
      access: { mode: "org" as const, teamIds: [], userIds: [] },
    };

    const teamRestrictedNotebook = {
      id: "nb-2",
      orgId: "org-1",
      name: "Team Notebook",
      createdAt: "2026-01-01",
      access: { mode: "restricted" as const, teamIds: ["team-a"], userIds: [] },
    };

    // User can access org-wide notebook
    const accessOpen = await requireNotebookAccess(normalUser, "org-1", openNotebook);
    expect(accessOpen).toBe("member");

    // User cannot access team-restricted notebook without team membership
    await expect(
      requireNotebookAccess(normalUser, "org-1", teamRestrictedNotebook)
    ).rejects.toThrow("forbidden");

    // Denormalized member.teamIds (#47 S10) — no per-team doc reads required
    await memoryStore.set("org/org-1/member/user-123", {
      role: "member",
      status: "active",
      teamIds: ["team-a"],
    });
    const accessTeam = await requireNotebookAccess(normalUser, "org-1", teamRestrictedNotebook);
    expect(accessTeam).toBe("member");
  });
});
