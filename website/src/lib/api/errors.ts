/** Turn Core/fetch errors into short UI copy (no raw `404 {"error":…}`). */

export function formatRetryWait(sec: number): string {
  const wait = Math.max(1, Math.ceil(sec));
  const mins = Math.floor(wait / 60);
  const rem = wait % 60;
  if (mins > 0) return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  return `${wait}s`;
}

export function rateLimitMessage(retryAfterSec?: number | null): string {
  if (typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    return `Rate limit reached. Try again in ${formatRetryWait(retryAfterSec)}.`;
  }
  return "Rate limit reached. Try again later.";
}

export function formatCloudError(err: unknown, fallback = "Something went wrong"): string {
  const statusCode = err && typeof err === "object" ? (err as { status?: unknown }).status : undefined;
  const retryAfterSec = err && typeof err === "object" ? (err as { retryAfterSec?: unknown }).retryAfterSec : undefined;
  if (statusCode === 429 || (typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec))) {
    return rateLimitMessage(typeof retryAfterSec === "number" ? retryAfterSec : undefined);
  }

  const raw = err instanceof Error ? err.message : String(err ?? fallback);
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/^Rate limit reached\./.test(trimmed)) return trimmed;

  const statusMatch = trimmed.match(/^(\d{3})\s+([\s\S]*)$/);
  const status = statusMatch ? Number(statusMatch[1]) : NaN;
  let body = statusMatch ? statusMatch[2].trim() : trimmed;

  try {
    const parsed = JSON.parse(body) as { error?: string; message?: string; code?: string; retryAfterSec?: number };
    if (parsed.code === "rate_limited" || status === 429) {
      return rateLimitMessage(parsed.retryAfterSec);
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) body = parsed.error.trim();
    else if (typeof parsed.message === "string" && parsed.message.trim()) {
      body = parsed.message.trim();
    }
  } catch {
    /* keep body */
  }

  if (status === 429) return rateLimitMessage();
  if (status === 404 || /^not found$/i.test(body)) {
    return "Not found";
  }
  if (status === 403 || /^forbidden$/i.test(body)) {
    return "You don’t have access";
  }
  if (status === 401 || /^unauthorized$/i.test(body)) {
    return "Sign in required";
  }
  if (Number.isFinite(status) && body && body !== trimmed) {
    return body;
  }
  if (Number.isFinite(status) && (!body || body.startsWith("{"))) {
    return fallback;
  }
  return body || fallback;
}

export function isNotFoundError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/^404\b/.test(raw.trim())) return true;
  return /not found/i.test(formatCloudError(err));
}

export function isForbiddenError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/^403\b/.test(raw.trim())) return true;
  const msg = formatCloudError(err);
  return /don’t have access|forbidden/i.test(msg);
}
