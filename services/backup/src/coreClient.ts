import { AsyncLocalStorage } from "node:async_hooks";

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
  const data = (await res.json().catch(() => ({}))) as { state?: string; leaseId?: string; error?: string };
  if (res.status === 409) return { state: "busy" };
  if (!res.ok) throw new Error(data.error || `claim ${res.status}`);
  return { state: data.state || "missing", leaseId: data.leaseId };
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
  const res = await coreFetch(`${coreBase()}/internal/storage/object?${q}`, { headers: headers() });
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

export async function uploadBackupArchive(orgId: string, notebookId: string, jobId: string, leaseId: string, zip: Buffer) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId });
  const res = await fetch(`${coreBase()}/internal/backup/archive?${q}`, {
    method: "PUT",
    headers: headers({ "content-type": "application/octet-stream" }),
    body: new Uint8Array(zip),
  });
  if (!res.ok) throw new Error((await res.text()) || `archive ${res.status}`);
}

export async function fetchImportArchive(orgId: string, notebookId: string, jobId: string, leaseId: string) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId });
  const res = await coreFetch(`${coreBase()}/internal/backup/import/archive?${q}`, { headers: headers() });
  if (!res.ok) throw new Error((await res.text()) || `import archive ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function uploadImportAsset(orgId: string, notebookId: string, jobId: string, leaseId: string, bytes: Buffer, contentType: string) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId });
  const res = await coreFetch(`${coreBase()}/internal/backup/import/asset?${q}`, {
    method: "PUT",
    headers: headers({ "content-type": contentType || "application/octet-stream" }),
    body: new Uint8Array(bytes),
  });
  if (!res.ok) throw new Error((await res.text()) || `import asset ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

export async function applyBackupImport(orgId: string, notebookId: string, jobId: string, leaseId: string, body: Record<string, unknown>) {
  const res = await post("/internal/backup/import/apply", { orgId, notebookId, jobId, leaseId, ...body });
  if (!res.ok) throw new Error((await res.text()) || `import apply ${res.status}`);
}

export async function putImportContent(orgId: string, notebookId: string, jobId: string, leaseId: string, entryId: string, document: unknown) {
  const q = new URLSearchParams({ orgId, notebookId, jobId, leaseId, entryId });
  const res = await coreFetch(`${coreBase()}/internal/backup/import/content?${q}`, {
    method: "PUT",
    headers: headers({ "content-type": "application/json" }),
    body: JSON.stringify(document),
  });
  if (!res.ok) throw new Error((await res.text()) || `import content ${res.status}`);
}
