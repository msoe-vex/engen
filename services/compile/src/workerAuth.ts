import { OAuth2Client } from "google-auth-library";

const oauth = new OAuth2Client();

function header(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name];
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() || "";
}

async function verifyTasksOidc(token: string): Promise<boolean> {
  const expectedSa = process.env.CLOUD_TASKS_SERVICE_ACCOUNT?.trim() || "";
  const audience = process.env.CLOUD_TASKS_OIDC_AUDIENCE?.trim() || "";
  if (!expectedSa || !audience) return false;
  try {
    const ticket = await oauth.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    return Boolean(payload?.email_verified && payload.email === expectedSa);
  } catch {
    return false;
  }
}

/** Local HTTP uses the shared secret. Cloud Tasks uses a Google OIDC token. */
export async function authorizeWorkerRequest(
  headers: Record<string, string | string[] | undefined>,
  verifyOidc: (token: string) => Promise<boolean> = verifyTasksOidc,
): Promise<boolean> {
  const secret = process.env.INTERNAL_SERVICE_SECRET?.trim();
  if (secret && header(headers, "x-internal-secret") === secret) return true;
  if (!secret && process.env.NODE_ENV !== "production" && process.env.ALLOW_INSECURE_INTERNAL === "1") return true;
  const match = /^Bearer\s+(.+)$/i.exec(header(headers, "authorization"));
  return match ? verifyOidc(match[1].trim()) : false;
}
