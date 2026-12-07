import { describe, it, expect, beforeEach } from "vitest";
import type { DocumentData, DocumentStore, DocumentQueryOpts } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import {
  decodePubSubPushData,
  handleDeadLetterJob,
} from "../src/jobs/deadLetter.js";

class MemoryDocumentStore implements DocumentStore {
  private docs = new Map<string, DocumentData>();
  async runTransaction<T>(callback: (transaction: import("../src/db/documentStore.js").DocumentTransaction) => Promise<T>): Promise<T> { return callback(this); }

  async count(): Promise<number> {
    return this.docs.size;
  }
  async get(path: string): Promise<DocumentData | null> {
    const doc = this.docs.get(path);
    return doc ? { ...doc } : null;
  }
  async set(path: string, data: Record<string, unknown>): Promise<void> {
    this.docs.set(path, { ...data, id: path.split("/").pop()! });
  }
  async update(path: string, data: Record<string, unknown>): Promise<void> {
    if (!this.docs.has(path)) throw new Error(`missing ${path}`);
    this.docs.set(path, { ...this.docs.get(path)!, ...data });
  }
  async delete(path: string): Promise<void> {
    this.docs.delete(path);
  }
  async query(): Promise<DocumentData[]> {
    return [];
  }
  async batch(): Promise<void> {}
}

describe("dead letter (#47 S8)", () => {
  let store: MemoryDocumentStore;

  beforeEach(() => {
    store = new MemoryDocumentStore();
    setDocumentStore(store);
  });

  it("decodes Pub/Sub push envelope", () => {
    const payload = {
      jobId: "j1",
      type: "compile",
      orgId: "o1",
      notebookId: "n1",
      payload: {},
    };
    const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
    expect(decodePubSubPushData({ message: { data } })).toEqual(payload);
  });

  it("fails an active job and is idempotent when already failed", async () => {
    await store.set("org/o1/notebook/n1/job/j1", {
      jobId: "j1",
      type: "compile",
      status: "running",
      resourceKey: "notebook",
      payload: {},
      createdBy: "u1",
      createdAt: "t0",
      updatedAt: "t0",
      orgId: "o1",
      notebookId: "n1",
    });

    const first = await handleDeadLetterJob({
      jobId: "j1",
      type: "compile",
      orgId: "o1",
      notebookId: "n1",
    });
    expect(first.status).toBe("failed");
    const doc = await store.get("org/o1/notebook/n1/job/j1");
    expect(doc?.status).toBe("failed");
    expect(String(doc?.error || "")).toMatch(/dead letter/i);

    const second = await handleDeadLetterJob({
      jobId: "j1",
      type: "compile",
      orgId: "o1",
      notebookId: "n1",
    });
    expect(second.status).toBe("already_terminal");
  });

  it("acks poison messages with missing fields", async () => {
    const r = await handleDeadLetterJob({ type: "compile" });
    expect(r.status).toBe("missing_fields");
  });
});
