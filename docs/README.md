# Documentation

Cloud engineering notebook: Better Auth (Passkeys, MFA, Social OAuth), Firestore + GCS, Hocuspocus/Yjs on Cloud Run.  
**One live storage path (GCP).** ZIP is backup, not sync.

## Start here by audience

| I am… | Read first |
| --- | --- |
| **New engineer** | [guides/onboarding-engineer.md](./guides/onboarding-engineer.md) → [guides/local-development.md](./guides/local-development.md) → [architecture/overview.md](./architecture/overview.md) |
| **Building features** | [reference/api-contracts.md](./reference/api-contracts.md) · [reference/schema.md](./reference/schema.md) · [specs/features/](./specs/features/) |
| **On-call / ops** | [ops/monitoring.md](./ops/monitoring.md) → [ops/runbooks/](./ops/runbooks/) |

## Structure

| Folder | Purpose |
| --- | --- |
| [guides/](./guides/) | Step-by-step how-tos (local dev, external services, smoke tests, onboarding) |
| [reference/](./reference/) | Exact contracts synced with code (`api-contracts.md`, `schema.md`, `env-vars.md`, `backup-archive.md`) |
| [architecture/](./architecture/) | System design, tenancy/ACL, realtime, async jobs, and ADRs |
| [specs/](./specs/) | Active feature (`FR-*`) and quality (`NFR-*`) specifications |
| [ops/](./ops/) | Monitoring, security checklists, incident runbooks, closed audit records ([#47](./ops/security-audit-47.md), [#48](./ops/privacy-audit-48.md)) |

**How to update docs:** [CONTRIBUTING-DOCS.md](./CONTRIBUTING-DOCS.md) · **Agents:** [../AGENTS.md](../AGENTS.md)

## Rule

One fact, one place. Guides say *steps*; reference says *contracts*; architecture says *why/where*; specs say *what*. Cross-link—do not duplicate.
