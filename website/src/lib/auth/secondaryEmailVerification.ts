/** Read and remove the verification credential from the browser-only fragment. */
export function takeSecondaryEmailToken(url: URL): string | null {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const token = fragment.get("token");
  if (token) {
    fragment.delete("token");
    url.hash = fragment.toString();
  }
  return token;
}
