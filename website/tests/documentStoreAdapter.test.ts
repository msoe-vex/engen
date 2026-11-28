import { describe, it, expect, beforeEach } from "vitest";
import type { DocumentBatchOp, DocumentData, DocumentQueryOpts, DocumentStore } from "@engineering-notebook/shared";
import { documentStoreAdapter } from "@/lib/auth/documentStoreAdapter";

class MemoryDocStore implements DocumentStore {
  docs = new Map<string, DocumentData>();
  batchCalls: DocumentBatchOp[][] = [];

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
  async batch(ops: DocumentBatchOp[]) {
    this.batchCalls.push(ops);
    for (const op of ops) {
      if (op.op === "delete") this.docs.delete(op.path);
      else if (op.op === "set") await this.set(op.path, op.data, { merge: op.merge });
      else if (op.op === "update") await this.update(op.path, op.data);
    }
  }
}

describe("documentStoreAdapter", () => {
  let store: MemoryDocStore;

  beforeEach(() => {
    store = new MemoryDocStore();
  });

  it("matches email case-insensitively but tokens case-sensitively", async () => {
    const factory = documentStoreAdapter(store);
    const adapter = factory({});

    await store.set("user/u1", { id: "u1", email: "ada@example.com", name: "Ada" });
    await store.set("session/s1", { id: "s1", userId: "u1", token: "SecretToken123" });

    const byEmail = await adapter.findOne({
      model: "user",
      where: [{ field: "email", operator: "eq", value: "ada@example.com" }],
    });
    expect(byEmail).toMatchObject({ id: "u1" });

    const wrongCaseToken = await adapter.findOne({
      model: "session",
      where: [{ field: "token", operator: "eq", value: "secrettoken123" }],
    });
    expect(wrongCaseToken).toBeNull();

    const exactToken = await adapter.findOne({
      model: "session",
      where: [{ field: "token", operator: "eq", value: "SecretToken123" }],
    });
    expect(exactToken).toMatchObject({ id: "s1" });
  });

  it("resolves user join on account findMany", async () => {
    const factory = documentStoreAdapter(store);
    const adapter = factory({});

    await store.set("user/u1", { id: "u1", email: "ada@example.com", name: "Ada" });
    await store.set("account/a1", {
      id: "a1",
      userId: "u1",
      providerId: "google",
      accountId: "g-123",
    });

    const accounts = await adapter.findMany<{ id: string; user?: { id: string } }>({
      model: "account",
      where: [
        { field: "providerId", operator: "eq", value: "google" },
        { field: "accountId", operator: "eq", value: "g-123" },
      ],
      join: { user: true },
    });

    expect(accounts).toHaveLength(1);
    expect(accounts[0].user?.id).toBe("u1");
  });

  it("uses store.batch() in deleteMany", async () => {
    const factory = documentStoreAdapter(store);
    const adapter = factory({});

    await store.set("session/s1", { id: "s1", userId: "u1" });
    await store.set("session/s2", { id: "s2", userId: "u1" });

    const deleted = await adapter.deleteMany({
      model: "session",
      where: [{ field: "userId", operator: "eq", value: "u1" }],
    });

    expect(deleted).toBe(2);
    expect(store.batchCalls).toHaveLength(1);
    expect(store.docs.size).toBe(0);
  });
});
