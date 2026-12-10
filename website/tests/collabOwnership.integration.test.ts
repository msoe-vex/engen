import Fastify from "../../services/core/tests/helpers/fastify";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import { expect, it, vi } from "vitest";
import type { CoreDocumentStore, DocumentTransaction } from "../../services/core/src/db/documentStore";
import { setDocumentStore } from "../../services/core/src/db/documentStore";
import { registerInternalServiceRoutes } from "../../services/core/src/routes/internalService";
import { MemoryStorage } from "../../services/core/src/storage/storagePort";

it("keeps concurrent editors on the active instance and recovers after takeover", async () => {
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "test-internal-secret");
  const docs = new Map<string, Record<string, unknown>>();
  let queue = Promise.resolve();
  let firestoreUnavailable = false;
  const tx: DocumentTransaction = {
    async get(path) { return docs.get(path) ?? null; },
    set(path, data, options) { docs.set(path, { ...(options?.merge ? docs.get(path) : {}), ...data }); },
    delete(path) { docs.delete(path); },
  };
  const store = {
    ...tx,
    async update(path: string, data: Record<string, unknown>) { tx.set(path, data, { merge: true }); },
    async runTransaction<T>(callback: (transaction: DocumentTransaction) => Promise<T>) {
      if (firestoreUnavailable) throw new Error("Firestore unavailable");
      const previous = queue;
      let release!: () => void;
      queue = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try { return await callback(tx); } finally { release(); }
    },
  } as unknown as CoreDocumentStore;
  setDocumentStore(store);
  const storage = new MemoryStorage();
  const app = Fastify();
  const processes: ChildProcessWithoutNullStreams[] = [];
  const providers: HocuspocusProvider[] = [];
  const documents: Y.Doc[] = [];

  async function startCollab(coreUrl: string) {
    const child = spawn(process.execPath, ["--import", "tsx", "services/collab/src/index.ts"], {
      cwd: resolve(process.cwd(), ".."),
      env: { ...process.env, NODE_ENV: "test", PORT: "0", CORE_API_URL: coreUrl, COLLAB_AUTH_DISABLED: "true", INTERNAL_SERVICE_SECRET: "test-internal-secret", APP_SECRETS_JSON: "" },
    });
    processes.push(child);
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    await vi.waitFor(() => {
      expect(child.exitCode, output).toBeNull();
      expect(output).toMatch(/Collaboration service listening on ws:\/\/[^:]+:\d+/);
    }, { timeout: 15_000, interval: 50 });
    const port = output.match(/Collaboration service listening on ws:\/\/[^:]+:(\d+)/)![1];
    return { child, url: `ws://127.0.0.1:${port}` };
  }

  function connect(url: string) {
    const document = new Y.Doc();
    documents.push(document);
    const acknowledgements: string[] = [];
    const provider = new HocuspocusProvider({ url, name: "org:o1:notebook:n1:entry:e1", token: "local", document,
      onStateless: ({ payload }) => { const message = JSON.parse(payload) as { type?: string; sha256?: string }; if (message.type === "durable-snapshot" && message.sha256) acknowledgements.push(message.sha256); },
    });
    providers.push(provider);
    return { document, provider, acknowledgements };
  }

  try {
    await registerInternalServiceRoutes(app, { verifySession: async () => ({ uid: "u1" }) }, storage, { send: async () => {} });
    await store.set("org/o1/notebook/n1/entry/e1", { title: "Entry", yjsRev: 0 });
    const coreUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const first = await startCollab(coreUrl);
    await vi.waitFor(() => expect(docs.get("system/collab-lease")?.ownerId).toBeTruthy(), { timeout: 10_000, interval: 50 });
    const firstOwner = docs.get("system/collab-lease")?.ownerId;
    const second = await startCollab(coreUrl);
    const one = connect(first.url);
    const two = connect(first.url);
    const standby = connect(second.url);
    await vi.waitFor(() => {
      expect(one.provider.isSynced).toBe(true);
      expect(two.provider.isSynced).toBe(true);
    }, { timeout: 15_000, interval: 50 });
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(second.url);
      socket.addEventListener("error", () => resolve(), { once: true });
      socket.addEventListener("open", () => { socket.close(); reject(new Error("Standby accepted a WebSocket")); }, { once: true });
    });
    expect(standby.provider.isSynced).toBe(false);

    const paragraph = (text: string) => {
      const element = new Y.XmlElement("paragraph");
      const value = new Y.XmlText();
      value.insert(0, text);
      element.insert(0, [value]);
      return element;
    };
    one.document.getXmlFragment("default").insert(0, [paragraph("First edit")]);
    two.document.getXmlFragment("default").insert(0, [paragraph("Second edit")]);
    await vi.waitFor(() => {
      for (const document of [one.document, two.document]) {
        expect(document.getXmlFragment("default").toString()).toContain("First edit");
        expect(document.getXmlFragment("default").toString()).toContain("Second edit");
      }
    }, { timeout: 10_000, interval: 50 });
    await vi.waitFor(async () => {
      const key = docs.get("org/o1/notebook/n1/entry/e1")?.yjsGcsPath;
      expect(typeof key).toBe("string");
      const bytes = await storage.getObject(key as string);
      expect(bytes).not.toBeNull();
      const hash = createHash("sha256").update(bytes!).digest("hex");
      expect(one.acknowledgements).toContain(hash);
      const saved = new Y.Doc();
      try {
        Y.applyUpdate(saved, bytes!);
        expect(saved.getXmlFragment("default").toString()).toContain("First edit");
        expect(saved.getXmlFragment("default").toString()).toContain("Second edit");
      } finally { saved.destroy(); }
    }, { timeout: 10_000, interval: 50 });

    const firstExit = once(first.child, "exit");
    firestoreUnavailable = true;
    const [exitCode] = await firstExit;
    expect(exitCode).toBe(1);
    firestoreUnavailable = false;
    tx.set("system/collab-lease", { expiresAt: 0 }, { merge: true });
    await vi.waitFor(() => expect(docs.get("system/collab-lease")?.ownerId).not.toBe(firstOwner), { timeout: 12_000, interval: 50 });
    await vi.waitFor(() => expect(standby.provider.isSynced).toBe(true), { timeout: 15_000, interval: 50 });
    expect(standby.document.getXmlFragment("default").toString()).toContain("First edit");
    expect(standby.document.getXmlFragment("default").toString()).toContain("Second edit");
  } finally {
    for (const provider of providers) provider.destroy();
    for (const document of documents) document.destroy();
    for (const child of processes) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await app.close();
    setDocumentStore(null);
    vi.unstubAllEnvs();
  }
}, 60_000);
