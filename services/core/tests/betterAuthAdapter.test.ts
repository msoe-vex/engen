import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { DocumentData, DocumentStore, DocumentQueryOpts } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { BetterAuthAdapter } from "../src/auth/betterAuthAdapter.js";

class MemoryDocStore implements DocumentStore {
  docs = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (transaction: import("../src/db/documentStore.js").DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }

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
  async batch() {}
}

describe("BetterAuthAdapter", () => {
  let store: MemoryDocStore;
  let adapter: BetterAuthAdapter;
  const origEnv = { ...process.env };

  beforeEach(() => {
    store = new MemoryDocStore();
    setDocumentStore(store);
    adapter = new BetterAuthAdapter();
    process.env.NODE_ENV = "test";
    delete process.env.AUTH_FALLBACK;
    delete process.env.SERVICE_ADMIN_UID;
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it("rejects empty or unknown opaque tokens", async () => {
    await expect(adapter.verifySession("")).rejects.toThrow(/Unauthorized/i);
    await expect(adapter.verifySession("nonexistent-token")).rejects.toThrow(/Unauthorized/i);
  });

  it("rejects expired sessions", async () => {
    await store.set("session/s1", {
      token: "expired-tok",
      userId: "u1",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await expect(adapter.verifySession("expired-tok")).rejects.toThrow(/expired/i);
  });

  it("resolves valid opaque session from user/{uid} and profile/{uid}", async () => {
    await store.set("session/s1", {
      token: "valid-tok",
      userId: "u1",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    await store.set("user/u1", {
      email: "ada@example.com",
      name: "Ada Lovelace",
      emailVerified: true,
    });
    await store.set("profile/u1", {
      uid: "u1",
      platformRole: "service_admin",
      grants: { platformAi: true },
    });

    const user = await adapter.verifySession("valid-tok");
    expect(user).toEqual({
      uid: "u1",
      email: "ada@example.com",
      displayName: "Ada Lovelace",
      platformRole: "service_admin",
      grants: { platformAi: true },
      emailVerified: true,
    });
  });

  it("blocks dev fallback tokens in production even if AUTH_FALLBACK=true", async () => {
    process.env.NODE_ENV = "production";
    process.env.AUTH_FALLBACK = "true";
    await expect(adapter.verifySession("service-admin")).rejects.toThrow(/Unauthorized/i);
    await expect(adapter.verifySession("u1|a@b.com")).rejects.toThrow(/Unauthorized/i);
  });

  it("allows dev fallback tokens only when NODE_ENV!==production and AUTH_FALLBACK=true", async () => {
    process.env.NODE_ENV = "development";
    process.env.AUTH_FALLBACK = "true";
    const admin = await adapter.verifySession("service-admin");
    expect(admin.uid).toBe("service-admin");
    expect(admin.platformRole).toBe("service_admin");
  });
});
