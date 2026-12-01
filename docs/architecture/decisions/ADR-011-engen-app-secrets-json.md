# ADR-011: One JSON Secret Manager secret + split GitHub secrets

Status: accepted  
Date: 2026-11  
Related: [env-vars](../../reference/env-vars.md), [external-services-setup](../../guides/external-services-setup.md)

## Context

Cloud Run mounted seven discrete Secret Manager secrets (`better-auth-secret`, `internal-service-secret`, OAuth client secrets, `resend-api-key`). That multiplied active secrets, version adds, and IAM bindings. Cloud Run `secret_key_ref` can only mount an entire secret as one env value — it cannot project JSON fields — so a single JSON blob still needs a runtime loader.

Operators still want independent rotation of OAuth keys and Resend in GitHub Environments.

## Decision

1. **One GCP secret** `engen-app-secrets` whose payload is a JSON object keyed by the discrete env var names apps already use.
2. **Mount** that secret as env `APP_SECRETS_JSON` on all five Cloud Run services.
3. **Keep separate GitHub Environment secrets**; CI runs `scripts/ci/sync-engen-app-secrets.sh` before `terraform apply` to assemble JSON (omit empty keys), add a version, and destroy older versions so only one SM version remains.
4. **Terraform** owns the secret shell, IAM, and mounts only — never secret values.
5. **Runtime loaders** (`loadAppSecretsFromEnv` / `load_app_secrets_from_env`) expand JSON at process start; local Compose leaves `APP_SECRETS_JSON` unset.
6. **Immediate cutover** — no dual-run of old per-key secrets.

## Consequences

- Fewer Secret Manager resources and version/access ops (billing).
- Rotating one GitHub secret rewrites the whole JSON version; SM rollback via prior versions is unavailable by policy (recover by re-assembling from GitHub).
- All services receive the full blob; unused keys sit in memory (accepted for v1).
