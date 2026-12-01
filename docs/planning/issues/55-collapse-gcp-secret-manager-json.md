# #55 — Collapse GCP Secret Manager into one JSON secret

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/55
- **Status:** Implemented on `microservices` (awaiting first deploy smoke)
- **Priority:** P2

## Details

Replace seven Cloud Run Secret Manager secrets with `engen-app-secrets` JSON mounted as `APP_SECRETS_JSON`. GitHub Environment secrets stay discrete. Sync via `scripts/ci/sync-engen-app-secrets.sh` before Terraform. Node + Python loaders; docs in ADR-011 / env-vars / external-services-setup.
