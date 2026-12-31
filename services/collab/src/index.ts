import { Server } from "@hocuspocus/server";
import * as Y from "yjs";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  loadAppSecretsFromEnv,
  parseCollabDocName,
} from "@engineering-notebook/shared";

loadAppSecretsFromEnv();

const port = Number(process.env.PORT || 1234);
const authDisabled = process.env.COLLAB_AUTH_DISABLED === "true";
const coreUrl = (process.env.CORE_API_URL || "http://localhost:8080").replace(/\/$/, "");
const internalSecret = process.env.INTERNAL_SERVICE_SECRET || "";
const ownerId = randomUUID();
let lease: { token: string; deadline: number } | null = null;
let sequence = 0;
let renewing = false;

function activeLease(): string {
  if (!lease || performance.now() >= lease.deadline) throw new Error("Collaboration temporarily unavailable; reconnect shortly");
  return lease.token;
}

function stopAfterLeaseLoss() {
  if (!lease) return;
  lease = null;
  console.error("Collaboration lease lost; closing connections to prevent conflicting edits");
  server.hocuspocus.closeConnections();
  process.exit(1);
}

async function renewLease() {
  if (renewing) return;
  renewing = true;
  const started = performance.now();
  try {
    const res = await fetch(`${coreUrl}/internal/collab/lease`, {
      method: "POST",
      headers: { ...internalHeaders(), "content-type": "application/json" },
      body: JSON.stringify({ ownerId }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`lease request failed: ${res.status}`);
    const next = await res.json() as { token: string; validForMs: number };
    const deadline = started + next.validForMs / 2;
    if (!next.token || !Number.isFinite(deadline) || performance.now() >= deadline || (lease && lease.token !== next.token)) {
      throw new Error("collaboration lease is no longer valid");
    }
    lease = { token: next.token, deadline };
  } catch (error) {
    if (lease) stopAfterLeaseLoss();
    else console.warn("Collaboration standby:", error instanceof Error ? error.message : String(error));
  } finally {
    renewing = false;
  }
}

function internalHeaders(): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (internalSecret) headers["x-internal-secret"] = internalSecret;
  return headers;
}

async function authorizeViaCore(
  token: string,
  orgId: string,
  notebookId: string,
  entryId: string
): Promise<{ uid: string }> {
  const res = await fetch(`${coreUrl}/internal/collab/authorize`, {
    method: "POST",
    headers: { ...internalHeaders(), "content-type": "application/json" },
    body: JSON.stringify({ token, orgId, notebookId, entryId }),
  });
  if (res.status === 401) throw new Error("Invalid session token");
  if (res.status === 403) throw new Error("Forbidden");
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`collab authorize failed: ${res.status} ${text}`);
  }
  const body = (await res.json()) as { uid?: string };
  if (!body.uid) throw new Error("Invalid authorize response");
  return { uid: body.uid };
}

function fragmentHasNodes(document: Y.Doc): boolean {
  return document.getXmlFragment("default").length > 0;
}

async function flushDocument(documentName: string, document: Y.Doc) {
  const parsed = parseCollabDocName(documentName);
  if (!parsed) return;

  // Persist Yjs only. Never flush TipTap stub JSON — that previously wiped entry bodies.
  // TipTap JSON is mirrored from the website via PUT …/content after sync.
  const yjsUpdate = Y.encodeStateAsUpdate(document);
  // Don't clobber GCS with an empty doc (failed load / brand-new unload race).
  if (!fragmentHasNodes(document) && yjsUpdate.byteLength < 64) {
    return;
  }
  // Yjs body only — entry title/authors/phase/date live on Core REST/Firestore.
  // Flushing Y.Map("meta") was overwriting header saves with stale collab meta.
  const payload = {
    orgId: parsed.orgId,
    notebookId: parsed.notebookId,
    entryId: parsed.entryId,
    ...(parsed.generation ? { generation: parsed.generation } : {}),
    yjsBase64: Buffer.from(yjsUpdate).toString("base64"),
    leaseToken: activeLease(),
    sequence: ++sequence,
  };

  const res = await fetch(`${coreUrl}/internal/collab/flush`, {
    method: "POST",
    headers: { ...internalHeaders(), "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  // An import replaced this entry; its editors reconnect to a new document.
  if (res.status === 410) {
    server.hocuspocus.closeConnections(documentName);
    return;
  }
  if (!res.ok) {
    if (res.status === 409) stopAfterLeaseLoss();
    throw new Error(`collab flush failed: ${res.status} ${await res.text()}`);
  }
}

async function loadYjsFromCore(documentName: string, document: Y.Doc) {
  const parsed = parseCollabDocName(documentName);
  if (!parsed) return;

  const url = new URL(`${coreUrl}/internal/collab/yjs`);
  url.searchParams.set("orgId", parsed.orgId);
  url.searchParams.set("notebookId", parsed.notebookId);
  url.searchParams.set("entryId", parsed.entryId);
  if (parsed.generation) url.searchParams.set("generation", parsed.generation);

  const res = await fetch(url, { headers: internalHeaders() });
  if (res.status === 404) return; // first open — no blob yet
  if (!res.ok) {
    const text = await res.text();
    console.error("collab yjs load failed", res.status, text);
    // Throw so Hocuspocus does not treat this as an empty new doc and flush-overwrite GCS.
    throw new Error(`collab yjs load failed: ${res.status}`);
  }
  const body = (await res.json()) as { yjsBase64?: string };
  if (!body.yjsBase64) return;
  Y.applyUpdate(document, new Uint8Array(Buffer.from(body.yjsBase64, "base64")));
}

const server = new Server({
  port,
  // Let Hocuspocus debounce onStoreDocument and flush-on-disconnect via its own timer.
  // A nested setTimeout previously returned before the write finished, so unload could
  // race a late empty flush.
  debounce: 500,
  maxDebounce: 2_000,
  async onUpgrade({ socket }) {
    try {
      if (!lease || performance.now() >= lease.deadline) await renewLease();
      activeLease();
    } catch {
      socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 5\r\n\r\n");
      throw null;
    }
  },
  async onConnect() {
    activeLease();
  },
  async onAuthenticate(data) {
    const leaseToken = activeLease();
    if (authDisabled) return { user: { uid: "local-dev" } };
    const token = typeof data.token === "string" ? data.token : "";
    if (!token) throw new Error("Missing session token");
    const parsed = parseCollabDocName(data.documentName);
    if (!parsed) {
      throw new Error(
        "Invalid document name; expected org:{orgId}:notebook:{notebookId}:entry:{entryId}"
      );
    }
    const user = await authorizeViaCore(token, parsed.orgId, parsed.notebookId, parsed.entryId);
    if (activeLease() !== leaseToken) throw new Error("Collaboration lease changed during authorization");
    return { user };
  },
  async onLoadDocument({ documentName, document }) {
    const token = activeLease();
    await loadYjsFromCore(documentName, document as Y.Doc);
    if (activeLease() !== token) throw new Error("Collaboration lease changed during load");
  },
  async onChange() {
    try { activeLease(); } catch { stopAfterLeaseLoss(); }
  },
  async onStoreDocument({ documentName, document }) {
    await flushDocument(documentName, document as Y.Doc);
  },
});

void renewLease();
setInterval(() => {
  if (lease && performance.now() >= lease.deadline) stopAfterLeaseLoss();
  void renewLease();
}, 5_000).unref();
await server.listen();
process.stdout.write(`Collaboration service listening on ${server.webSocketURL}\n`);
