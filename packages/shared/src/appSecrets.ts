/**
 * Expand Cloud Run `APP_SECRETS_JSON` (Secret Manager `engen-app-secrets`)
 * into discrete process.env keys. Local Compose / `.env` leave APP_SECRETS_JSON
 * unset and keep using plain env vars.
 *
 * Explicit non-empty env wins over JSON (debug / Compose override).
 */
export function loadAppSecretsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): void {
  const raw = env.APP_SECRETS_JSON?.trim();
  if (!raw) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("APP_SECRETS_JSON is not valid JSON");
  }

  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new Error("APP_SECRETS_JSON must be a JSON object");
  }

  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>
  )) {
    if (typeof value !== "string" || value === "") continue;
    const existing = env[key];
    if (existing != null && existing !== "") continue;
    env[key] = value;
  }
}
