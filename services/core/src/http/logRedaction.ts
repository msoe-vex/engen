/** Keep request paths useful without retaining query strings or credentials. */
export function redactLogValue(value: unknown, path: string[]): string {
  if (path[path.length - 1] === "url" && typeof value === "string") return value.split("?", 1)[0];
  return "[Redacted]";
}

export const coreLogRedaction = {
  paths: ["req.headers.authorization", "req.headers['proxy-authorization']", "req.headers.cookie", "req.headers['x-internal-secret']", "req.headers['x-api-key']", "res.headers['set-cookie']", "req.url"],
  censor: redactLogValue,
};
