/**
 * #47 S7 — SSRF guard for optional BYOK `baseUrl` (and any future server-side URL fetch).
 *
 * Do **not** add fetch-by-arbitrary-user-URL features without calling this (or stricter)
 * first. Prefer fixed provider endpoints over user-supplied hosts.
 */

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google.internal.",
]);

function isPrivateOrLocalIp(hostname: string): boolean {
  // IPv4 literals
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (m) {
    const octets = m.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return true;
    const [a, b] = octets;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local / GCP metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  // IPv6 literals (coarse)
  const h = hostname.toLowerCase();
  if (h === "::1") return true;
  if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  return false;
}

/**
 * Validate an absolute http(s) URL is safe for server-side egress.
 * Throws Error with a short message on rejection.
 */
export function assertSafeOutboundUrl(raw: string, opts?: { allowHttp?: boolean }): URL {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("URL required");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid URL");
  }
  const allowHttp = opts?.allowHttp === true;
  if (parsed.protocol === "https:") {
    // ok
  } else if (allowHttp && parsed.protocol === "http:") {
    // ok (browser-local GenAI only — never for Core BYOK)
  } else {
    throw new Error("URL must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL must not include credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new Error("URL host required");
  if (BLOCKED_HOSTS.has(host) || host.endsWith(".localhost")) {
    throw new Error("URL host is not allowed");
  }
  if (isPrivateOrLocalIp(host)) {
    throw new Error("URL must not target a private or link-local address");
  }
  return parsed;
}
