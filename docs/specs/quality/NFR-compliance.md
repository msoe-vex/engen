# NFR-compliance: Compliance posture

Status: partial (FERPA-minded hygiene target locked via [#48](https://github.com/msoe-vex/engen/issues/48))  
Related: [NFR-privacy](./NFR-privacy.md), [NFR-security](./NFR-security.md), [privacy audit #48](../../ops/privacy-audit-48.md)

## Target posture

**FERPA-minded privacy hygiene + accurate Terms/Privacy claims** for a US school/robotics cloud notebook. Not a claim of formal FERPA institutional compliance, COPPA certification, GDPR readiness, or SOC 2 unless separately locked.

Deferred unless a buyer/counsel trigger: full GDPR/DPA+SCC package, COPPA age-gate program, CCPA “Do Not Sell” UI (we claim no sale — keep honest), marketing unsubscribe (no marketing product today).

If paid subscriptions are introduced, disclose renewal terms, billing cadence, and cancellation instructions before checkout and in confirmation and renewal emails. Confirm jurisdiction-specific requirements before launch.

## Requirement

- Clear data-plane boundaries (Auth / Firestore metadata / GCS blobs / no client Admin SDK).
- Document where student or organizational data lives for future FERPA/GDPR reviews.
- Production secrets in Secret Manager / env—not in git.
- User-facing legal claims must match product (account/org delete, export scope, subprocessors, email types).

## Current implementation

- Architecture and schema docs describe stores; production region `us-central1`.
- Self-service account delete: Core `DELETE /user/me` + website `DELETE /api/account` (sole-owner guard).
- Org/notebook delete purges metadata + GCS via existing cascades.
- Subprocessors in Privacy: GCP (+ Vertex when used), OAuth IdPs, Resend.
- Transactional email only (NotificationPort / Resend).

## Retention / deletion (stub)

| Action | Effect |
| --- | --- |
| Delete notebook / organization | Metadata + stored assets removed from active Firestore/GCS |
| Delete account | Profile, auth, memberships, email claims removed; org content remains with the org |
| Soft-deleted entries | Remain until notebook/org purge or permanent trash purge |

No multi-year archival SLA is published yet; backups follow GCP defaults until a customer DPA requires otherwise.

## Verification

- Review [schema](../../reference/schema.md) + [architecture overview](../../architecture/overview.md) during security/privacy review
- Legal pages: `/privacy`, `/terms` ← `website/public/content/legal/` (copied into Docker via `public/`)

## Gaps

- Formal DPA / SCC package for institutional tenants
- Explicit multi-year retention SLA beyond “active production purge”
- Region pinning commitments beyond current `us-central1` honesty
