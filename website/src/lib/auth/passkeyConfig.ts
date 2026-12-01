/**
 * Passkey / WebAuthn relying-party helpers.
 *
 * Android Chrome + third-party Credential Managers (e.g. Bitwarden) fail when:
 * - `authenticatorAttachment: "platform"` excludes cross-platform providers
 * - `origin` / `rpID` disagree with the page origin (trailing slashes are a common culprit)
 *
 * Keep `residentKey` / `userVerification` at `"preferred"` and omit attachment
 * so platform authenticators and password managers both remain eligible.
 */

export type PasskeyAuthenticatorSelection = {
  residentKey: "preferred";
  userVerification: "preferred";
};

/** Strip trailing slashes so WebAuthn origin matches the browser page origin. */
export function normalizeAuthBaseUrl(raw: string | undefined | null, fallback = "http://localhost:3000"): string {
  const value = (raw ?? "").trim();
  if (!value) return fallback.replace(/\/+$/, "");
  const withScheme = value.startsWith("http://") || value.startsWith("https://") ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, "");
}

export function resolvePasskeyRpID(appUrl: string | undefined | null): string {
  const base = normalizeAuthBaseUrl(appUrl);
  try {
    return new URL(base).hostname || "localhost";
  } catch {
    return "localhost";
  }
}

export function resolvePasskeyOrigin(appUrl: string | undefined | null): string {
  const base = normalizeAuthBaseUrl(appUrl);
  try {
    // WebAuthn origin is scheme + host + port only (never a path or trailing slash)
    return new URL(base).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/** Explicit selection criteria — never set authenticatorAttachment. */
export function passkeyAuthenticatorSelection(): PasskeyAuthenticatorSelection {
  return {
    residentKey: "preferred",
    userVerification: "preferred",
  };
}

export function buildPasskeyPluginOptions(env: {
  BETTER_AUTH_URL?: string;
  NEXT_PUBLIC_APP_URL?: string;
}) {
  const appUrl = env.BETTER_AUTH_URL || env.NEXT_PUBLIC_APP_URL;
  return {
    rpID: resolvePasskeyRpID(appUrl),
    rpName: "Engineering Notebook",
    origin: resolvePasskeyOrigin(appUrl),
    authenticatorSelection: passkeyAuthenticatorSelection(),
  };
}
