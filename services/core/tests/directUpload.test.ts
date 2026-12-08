import { beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { DocumentData, DocumentStore } from "@engineering-notebook/shared";
import { setDocumentStore } from "../src/db/documentStore.js";
import { MemoryStorage, type StoragePort } from "../src/storage/storagePort.js";
import { createAuthGuard } from "../src/http/authPlugin.js";
import type { AuthPort } from "../src/auth/authPort.js";
import { registerBinaryParsers } from "../src/http/binaryParser.js";
import { registerAssetsRoutes } from "../src/routes/assets.js";

class SimpleDocStore implements DocumentStore {
  docs = new Map<string, DocumentData>();
  async get(path: string) {
    return this.docs.get(path) ?? null;
  }
  async set(path: string, data: DocumentData) {
    this.docs.set(path, data);
  }
  async update(path: string, data: Partial<DocumentData>) {
    const prev = this.docs.get(path) ?? {};
    this.docs.set(path, { ...prev, ...data });
  }
  async delete(path: string) {
    this.docs.delete(path);
  }
  async query(collectionPath: string) {
    const prefix = `${collectionPath}/`;
    const out: Array<DocumentData & { id: string }> = [];
    for (const [k, v] of this.docs.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) {
        out.push({ ...v, id: k.slice(prefix.length) });
      }
    }
    return out;
  }
  async batch() {}
  async runTransaction<T>(fn: (tx: DocumentStore) => Promise<T>) {
    return fn(this);
  }
}

function makeTestAuth(uid = "user-1"): AuthPort {
  return {
    verifySession: async () => ({
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
    }),
  };
}

describe("direct storage uploads (#74)", () => {
  let store: SimpleDocStore;

  beforeEach(async () => {
    store = new SimpleDocStore();
    setDocumentStore(store);
    await store.set("org/org-1", { name: "Test Org", createdBy: "user-1" });
    await store.set("org/org-1/member/user-1", { role: "admin", email: "user-1@example.com" });
    await store.set("org/org-1/notebook/nb-1", { name: "Test NB", createdBy: "user-1" });
  });

  it("issues signed upload URL, blocks /content, and verifies object on /complete", async () => {
    const backing = new MemoryStorage();
    const gcsLikeStorage: StoragePort = {
      putObject: (k, d, c) => backing.putObject(k, d, c),
      putObjectStream: (k, s, c) => backing.putObjectStream(k, s, c),
      getObject: (k) => backing.getObject(k),
      exists: (k) => backing.exists(k),
      statObject: (k) => backing.statObject(k),
      copyObject: (s, d) => backing.copyObject(s, d),
      deleteObject: (k) => backing.deleteObject(k),
      publicUrl: (k) => backing.publicUrl(k),
      getSignedUrl: async (key, action) =>
        action === "write"
          ? `https://storage.googleapis.com/upload/${encodeURIComponent(key)}?X-Goog-Signature=test`
          : `https://storage.googleapis.com/read/${encodeURIComponent(key)}`,
    };

    const app = Fastify();
    registerBinaryParsers(app);
    app.addHook("preHandler", createAuthGuard(makeTestAuth()));
    await registerAssetsRoutes(app, gcsLikeStorage, { send: async () => {} } as never);

    const auth = { authorization: "Bearer test" };

    const createRes = await app.inject({
      method: "POST",
      url: "/org/org-1/assets",
      headers: auth,
      payload: { contentType: "image/png", byteSize: 4 },
    });
    expect(createRes.statusCode).toBe(200);
    const created = createRes.json();
    expect(created.uploadUrl).toContain("https://storage.googleapis.com/upload/");
    expect(created.uploadMethod).toBe("PUT");
    expect(created.uploadPath).toBeUndefined();
    expect(created.asset.status).toBe("pending");

    // /content is blocked when direct upload is active
    const contentRes = await app.inject({
      method: "PUT",
      url: `/org/org-1/assets/${created.asset.id}/content`,
      payload: Buffer.from("test"),
      headers: { ...auth, "content-type": "image/png" },
    });
    expect(contentRes.statusCode).toBe(403);

    // /complete before upload returns 404
    const missingRes = await app.inject({
      method: "POST",
      url: `/org/org-1/assets/${created.asset.id}/complete`,
      headers: auth,
    });
    expect(missingRes.statusCode).toBe(404);

    // Simulate wrong content-type uploaded to storage -> 400 + object deleted
    await backing.putObject(created.asset.gcsPath, Buffer.from("bad"), "text/plain");
    const mismatchRes = await app.inject({
      method: "POST",
      url: `/org/org-1/assets/${created.asset.id}/complete`,
      headers: auth,
    });
    expect(mismatchRes.statusCode).toBe(400);
    expect(await backing.exists(created.asset.gcsPath)).toBe(false);

    // Simulate valid upload to storage -> 200 + ready + idempotent retry
    await backing.putObject(created.asset.gcsPath, Buffer.from("png!"), "image/png");
    const completeRes = await app.inject({
      method: "POST",
      url: `/org/org-1/assets/${created.asset.id}/complete`,
      headers: auth,
    });
    expect(completeRes.statusCode).toBe(200);
    const completed = completeRes.json();
    expect(completed.ok).toBe(true);
    expect(completed.asset.status).toBe("ready");
    expect(completed.asset.byteSize).toBe(4);

    const retryRes = await app.inject({
      method: "POST",
      url: `/org/org-1/assets/${created.asset.id}/complete`,
      headers: auth,
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().asset.status).toBe("ready");
  });

  it("preserves MemoryStorage /content fallback for notebook assets in unit tests", async () => {
    const storage = new MemoryStorage();
    const app = Fastify();
    registerBinaryParsers(app);
    app.addHook("preHandler", createAuthGuard(makeTestAuth()));
    await registerAssetsRoutes(app, storage, { send: async () => {} } as never);

    const auth = { authorization: "Bearer test" };

    const createRes = await app.inject({
      method: "POST",
      url: "/org/org-1/notebook/nb-1/assets",
      headers: auth,
      payload: { contentType: "image/jpeg", byteSize: 5 },
    });
    expect(createRes.statusCode).toBe(200);
    const created = createRes.json();
    expect(created.uploadPath).toBe(`/org/org-1/notebook/nb-1/assets/${created.asset.id}/content`);

    const putRes = await app.inject({
      method: "PUT",
      url: created.uploadPath,
      payload: Buffer.from("hello"),
      headers: { ...auth, "content-type": "image/jpeg" },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json()).toEqual({ ok: true, byteSize: 5 });
  });
});
