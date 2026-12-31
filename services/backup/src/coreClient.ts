import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";

const deadline = new AsyncLocalStorage<AbortSignal>();

function coreBase(): string {
  return (process.env.CORE_API_URL || "http://core:8080").replace(/\/$/, "");
}

function headers(extra?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...(extra || {}) };
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (secret) out["x-internal-secret"] = secret;
  return out;
}

function coreFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: deadline.getStore() });
}

/** Stop staging before the 600s delivery deadline so the outcome can still be recorded. */
export async function beforeDeadline<T>(run: () => Promise<T>, limitMs = 540_000): Promise<T> {
  const signal = AbortSignal.timeout(limitMs);
  try {
    const result = await deadline.run(signal, run);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw new Error("Backup took too long. Please try again.");
    throw error;
  }
}

async function post(path: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${coreBase()}${path}`, { method: "POST", headers: headers({ "content-type": "application/json" }), body: JSON.stringify(body) });
}

export async function claimBackupJob(orgId: string, notebookId: string, jobId: string, type: "backup.export" | "backup.import" = "backup.export") {
  const res = await post("/internal/jobs/claim", { orgId, notebookId, jobId, type });
  const data = (await res.json().catch(() => ({}))) as { state?: string; leaseId?: string; error?: string; payload?: Record<string, unknown> };
  if (res.status === 409) return { state: "busy", payload: {} as Record<string, unknown> };
  if (!res.ok) throw new Error(data.error || `claim ${res.status}`);
  return { state: data.state || "missing", leaseId: data.leaseId, payload: data.payload || {} };
}

export async function heartbeatBackupJob(orgId: string, notebookId: string, jobId: string, leaseId: string, status: string, progress: number) {
  await post("/internal/backup/progress", { orgId, notebookId, jobId, leaseId, status, progress }).catch(() => undefined);
}

export async function failBackupJob(orgId: string, notebookId: string, jobId: string, leaseId: string, error: string, retry = false) {
  const res = await post("/internal/backup/failed", { orgId, notebookId, jobId, leaseId, error, ...(retry ? { status: "retry" } : {}) });
  if (!res.ok) throw new Error(`Could not record backup failure (${res.status})`);
}

export async function fetchCompileSnapshot(orgId: string, notebookId: string) {
  const res = await coreFetch(`${coreBase()}/internal/compile/snapshot?orgId=${encodeURIComponent(orgId)}&notebookId=${encodeURIComponent(notebookId)}`, {
    headers: headers({ Accept: "application/json" }),
  });
  if (!res.ok) throw new Error(`snapshot ${res.status}`);
  return res.json() as Promise<{
    notebook: Record<string, unknown> & { id: string; name?: string; title?: string; subtitle?: string; logoAssetId?: string; folders?: Record<string, unknown>; phases?: Record<string, unknown>; orgId?: string };
    members: Array<{ id: string; name?: string; role?: string; order?: number; imageAssetId?: string }>;
    entries: Record<string, Record<string, unknown> & { tipTapGcsPath: string; assetIds?: string[]; deletedAt?: string | null }>;
    assets: Record<string, { contentType: string; gcsPath: string }>;
  }>;
}

export async function fetchStorageObject(orgId: string, notebookId: string, key: string): Promise<Buffer | null> {
  const q = new URLSearchParams({ orgId, notebookId, key });
  let res = await coreFetch(`${coreBase()}/internal/storage/object?${q}`, { headers: headers({ "x-accept-signed-url": "1" }) });
  if (res.ok && res.headers.get("x-signed-url")) res = await coreFetch(((await res.json()) as { url: string }).url, {});
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`storage ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function fetchPublications(orgId: string, notebookId: string, jobId: string, leaseId: string) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId });
  const res = await coreFetch(`${coreBase()}/internal/backup/publications?${q}`, { headers: headers({ Accept: "application/json" }) });
  if (!res.ok) throw new Error(`publications ${res.status}`);
  return ((await res.json()) as { publications: Array<{ id: string; label?: string; createdAt: string; gcsPath: string }> }).publications;
}

export type Lease = { orgId: string; notebookId: string; jobId: string; leaseId: string };

async function failure(res: Response, label: string): Promise<Error> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as { message?: string; error?: string };
    return new Error(body.message || body.error || `${label} ${res.status}`);
  } catch { return new Error(text || `${label} ${res.status}`); }
}

async function call<T = { ok: boolean }>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await post(path, body);
  if (!res.ok) throw await failure(res, path);
  return res.json() as Promise<T>;
}

const transfer = (lease: Lease, kind: string) => call<{ url: string | null; id?: string }>("/internal/backup/transfer", { ...lease, transfer: kind });

async function putFile(url: string, file: string, init: Record<string, string>) {
  const res = await fetch(url, {
    method: "PUT", body: Readable.toWeb(fs.createReadStream(file)) as unknown as BodyInit, duplex: "half",
    headers: { ...init, "content-length": String(fs.statSync(file).size) },
  } as RequestInit);
  if (!res.ok) throw await failure(res, "upload");
}

export async function uploadBackupArchive(lease: Lease, file: string) {
  const { url } = await transfer(lease, "write-archive");
  if (!url) return putFile(`${coreBase()}/internal/backup/archive?${new URLSearchParams(lease)}`, file, headers({ "content-type": "application/octet-stream" }));
  await putFile(url, file, { "content-type": "application/zip" });
  await transfer(lease, "finish-archive");
}

export async function fetchImportArchive(lease: Lease, file: string) {
  const { url } = await transfer(lease, "read-archive");
  const res = url ? await coreFetch(url, {}) : await coreFetch(`${coreBase()}/internal/backup/import/archive?${new URLSearchParams(lease)}`, { headers: headers() });
  if (!res.ok || !res.body) throw await failure(res, "import archive");
  await pipeline(Readable.fromWeb(res.body as ReadableStream), fs.createWriteStream(file));
}

export async function uploadImportPdf(lease: Lease, file: string): Promise<string> {
  const { url, id } = await transfer(lease, "write-pdf");
  if (url && id) {
    await putFile(url, file, { "content-type": "application/pdf" });
    return id;
  }
  const res = await coreFetch(`${coreBase()}/internal/backup/import/pdf?${new URLSearchParams(lease)}`, {
    method: "PUT", headers: headers({ "content-type": "application/pdf" }), body: new Uint8Array(fs.readFileSync(file)),
  });
  if (!res.ok) throw await failure(res, "import PDF");
  return ((await res.json()) as { id: string }).id;
}

export async function fetchImportDestination(lease: Lease) {
  const res = await coreFetch(`${coreBase()}/internal/backup/import/destination?${new URLSearchParams(lease)}`, { headers: headers() });
  if (!res.ok) throw await failure(res, "import destination");
  return res.json() as Promise<{
    entries: Record<string, { trashed: boolean }>;
    publications: Array<{ id: string; sourceId?: string; sha256?: string }>;
    freePublicationSlots: number;
  }>;
}

export const finishImportPreview = (lease: Lease, result: Record<string, unknown>) => call("/internal/backup/import/preview", { ...lease, result });

export async function uploadImportAsset(orgId: string, notebookId: string, jobId: string, leaseId: string, bytes: Buffer, contentType: string) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId });
  const res = await coreFetch(`${coreBase()}/internal/backup/import/asset?${q}`, {
    method: "PUT",
    headers: headers({ "content-type": contentType || "application/octet-stream" }),
    body: new Uint8Array(bytes),
  });
  if (!res.ok) throw await failure(res, "import asset");
  return ((await res.json()) as { id: string }).id;
}

export const applyBackupImport = (lease: Lease, body: Record<string, unknown>) => call("/internal/backup/import/apply", { ...lease, ...body });

export async function putImportContent(orgId: string, notebookId: string, jobId: string, leaseId: string, entryId: string, document: unknown) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId, entryId });
  const res = await coreFetch(`${coreBase()}/internal/backup/import/content?${q}`, {
    method: "PUT",
    headers: headers({ "content-type": "application/json" }),
    body: JSON.stringify(document),
  });
  if (!res.ok) throw await failure(res, "import content");
}
