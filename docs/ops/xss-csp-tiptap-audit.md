# XSS / CSP / TipTap audit (#47 S5)

Status: **audit complete** (2026-12-01 America/Chicago). Not a full penetration test.

## Surfaces

| Surface | Behavior | Risk |
| --- | --- | --- |
| TipTap editor (`RichTextArea`) | Document JSON sanitized via `sanitizeTipTapDoc` against allowed node types before apply | Medium residual — schema allowlist, not HTML string sanitize |
| Entry HTML render | TipTap ProseMirror render (React), not raw `dangerouslySetInnerHTML` of entry HTML | Lower if nodes stay constrained |
| About page | `dangerouslySetInnerHTML` for a **static** CSS blink string only | Low |
| Public org / notebook pages | Server/client render of org CMS fields (text + asset URLs) | Medium if future rich HTML is added without sanitizer |
| Core security headers | `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` | Good baseline; **no CSP** yet |
| GenAI base URL (browser) | `sanitizeGenAIBaseUrl` allows localhost http for BYOK local servers | Intentional for desktop; Core BYOK blocks private hosts (#47 S7) |

## Findings

1. **No Content-Security-Policy** on website or Core — defer hardening (nonce/hash CSP) as a follow-up; not blocking #47 close if accepted.
2. **TipTap** relies on node-type allowlisting (`sanitizeTipTapDoc`) rather than DOMPurify on HTML strings — adequate for current JSON-only storage; **do not** introduce HTML paste → `dangerouslySetInnerHTML` without a sanitizer.
3. **Asset/image URLs** from org/notebook content should stay on signed/app URLs (GCS via Core), not arbitrary remote scripts.

## Recommendations (defer / follow-up)

- Add a report-only then enforcing CSP on website (default-src 'self'; connect-src Core/Collab/auth; img-src https data blob).
- If any CMS field becomes rich HTML, use a single shared sanitizer (DOMPurify or isomorphic equivalent).
- Keep Core 5xx non-echoing and TipTap schema strict.

## Disposition

**Accept residual risk for v1** with the controls above; CSP + deeper TipTap HTML review filed as deferred under #47 S5.
