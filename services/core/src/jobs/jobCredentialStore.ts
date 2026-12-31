/** Short-lived judge credentials are never part of a job or delivery envelope. */
export type JudgeCredential = {
  provider: string;
  apiKey: string;
  model: string;
};

export function isJudgeCredential(value: unknown): value is JudgeCredential {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return Object.keys(data).every((key) => ["provider", "apiKey", "model"].includes(key)) &&
    [data.provider, data.apiKey, data.model].every((item) => typeof item === "string" && item.length > 0 && item.length <= 4096);
}

export interface JobCredentialStore {
  put(jobId: string, credential: JudgeCredential, expiresAt: number): Promise<void>;
  get(jobId: string, expiresAt: number): Promise<JudgeCredential | null>;
  delete(jobId: string): Promise<void>;
}
