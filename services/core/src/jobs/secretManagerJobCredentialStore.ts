import { GoogleAuth } from "google-auth-library";
import { isJudgeCredential, type JobCredentialStore, type JudgeCredential } from "./jobCredentialStore.js";

type Api = { request<T>(options: { url: string; method: "GET" | "POST" | "DELETE"; data?: unknown }): Promise<{ data: T }> };
const maximumLifetimeMs = 30 * 60_000;

function secretId(jobId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) throw new Error("Invalid job credential identifier");
  return `judge-job-${jobId}`;
}
function notFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  return value.status === 404 || value.code === 404 || value.response?.status === 404;
}

/** Only Core receives Secret Manager access; worker requests are checked by Core. */
export class SecretManagerJobCredentialStore implements JobCredentialStore {
  private readonly auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  constructor(private readonly projectId: string, private readonly testApi?: Api) {
    if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId)) throw new Error("Invalid credential store project");
  }
  private async api(): Promise<Api> { return this.testApi || await this.auth.getClient() as unknown as Api; }
  private base(): string { return `https://secretmanager.googleapis.com/v1/projects/${this.projectId}/secrets`; }

  async put(jobId: string, credential: JudgeCredential, expiresAt: number): Promise<void> {
    const id = secretId(jobId);
    if (!isJudgeCredential(credential) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + maximumLifetimeMs) throw new Error("Invalid job credential or expiry");
    try {
      const api = await this.api();
      await api.request({ url: `${this.base()}?secretId=${id}`, method: "POST", data: { replication: { automatic: {} }, expireTime: new Date(expiresAt).toISOString() } });
      try {
        await api.request({ url: `${this.base()}/${id}:addVersion`, method: "POST", data: { payload: { data: Buffer.from(JSON.stringify(credential)).toString("base64") } } });
      } catch {
        await this.delete(jobId).catch(() => undefined);
        throw new Error("Could not store job credential");
      }
    } catch {
      throw new Error("Could not store job credential");
    }
  }

  async get(jobId: string, expiresAt: number): Promise<JudgeCredential | null> {
    const id = secretId(jobId);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
    try {
      const response = await (await this.api()).request<{ payload?: { data?: string } }>({ url: `${this.base()}/${id}/versions/1:access`, method: "GET" });
      if (expiresAt <= Date.now() || typeof response.data.payload?.data !== "string") return null;
      const value: unknown = JSON.parse(Buffer.from(response.data.payload.data, "base64").toString("utf8"));
      return isJudgeCredential(value) ? value : null;
    } catch (error) {
      if (notFound(error)) return null;
      throw new Error("Could not retrieve job credential");
    }
  }

  async delete(jobId: string): Promise<void> {
    const id = secretId(jobId);
    try { await (await this.api()).request({ url: `${this.base()}/${id}`, method: "DELETE" }); }
    catch (error) {
      if (notFound(error)) return;
      throw new Error("Could not delete job credential");
    }
  }
}
