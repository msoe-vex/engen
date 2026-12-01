#!/usr/bin/env bash
# Assemble discrete app secrets from the environment into one GCP Secret Manager
# secret (engen-app-secrets), add a version, then destroy older versions so only
# one remains. Intended for CI after WIF auth and before terraform apply.
#
# Env inputs (same names as GitHub Environment secrets):
#   BETTER_AUTH_SECRET
#   INTERNAL_SERVICE_SECRET
#   GOOGLE_CLIENT_SECRET
#   OAUTH_GITHUB_CLIENT_SECRET  → JSON key GITHUB_CLIENT_SECRET
#   DISCORD_CLIENT_SECRET
#   LINKEDIN_CLIENT_SECRET
#   RESEND_API_KEY
#
# Optional:
#   APP_SECRETS_SECRET_ID  (default: engen-app-secrets)
set -euo pipefail

SECRET_ID="${APP_SECRETS_SECRET_ID:-engen-app-secrets}"

if ! command -v jq >/dev/null 2>&1; then
  echo "sync-engen-app-secrets: jq is required" >&2
  exit 1
fi
if ! command -v gcloud >/dev/null 2>&1; then
  echo "sync-engen-app-secrets: gcloud is required" >&2
  exit 1
fi

# Omit empty keys so partial GitHub Environments do not wipe working values with "".
PAYLOAD="$(
  jq -n \
    --arg BETTER_AUTH_SECRET "${BETTER_AUTH_SECRET:-}" \
    --arg INTERNAL_SERVICE_SECRET "${INTERNAL_SERVICE_SECRET:-}" \
    --arg GOOGLE_CLIENT_SECRET "${GOOGLE_CLIENT_SECRET:-}" \
    --arg GITHUB_CLIENT_SECRET "${OAUTH_GITHUB_CLIENT_SECRET:-}" \
    --arg DISCORD_CLIENT_SECRET "${DISCORD_CLIENT_SECRET:-}" \
    --arg LINKEDIN_CLIENT_SECRET "${LINKEDIN_CLIENT_SECRET:-}" \
    --arg RESEND_API_KEY "${RESEND_API_KEY:-}" \
    '{
       BETTER_AUTH_SECRET: $BETTER_AUTH_SECRET,
       INTERNAL_SERVICE_SECRET: $INTERNAL_SERVICE_SECRET,
       GOOGLE_CLIENT_SECRET: $GOOGLE_CLIENT_SECRET,
       GITHUB_CLIENT_SECRET: $GITHUB_CLIENT_SECRET,
       DISCORD_CLIENT_SECRET: $DISCORD_CLIENT_SECRET,
       LINKEDIN_CLIENT_SECRET: $LINKEDIN_CLIENT_SECRET,
       RESEND_API_KEY: $RESEND_API_KEY
     } | with_entries(select(.value != ""))'
)"

KEY_COUNT="$(jq 'length' <<<"$PAYLOAD")"
if [[ "$KEY_COUNT" -eq 0 ]]; then
  echo "sync-engen-app-secrets: warning: assembled JSON has no keys (all env secrets empty)" >&2
fi

gcloud secrets create "$SECRET_ID" --replication-policy="automatic" 2>/dev/null || true

printf '%s' "$PAYLOAD" | gcloud secrets versions add "$SECRET_ID" --data-file=-

# Keep exactly one version: destroy every non-destroyed version except the newest.
# `name` may be a bare version id ("3") or a full resource path; normalize to id.
mapfile -t VERSIONS < <(
  gcloud secrets versions list "$SECRET_ID" \
    --filter='state!=DESTROYED' \
    --sort-by='~createTime' \
    --format='value(name)' \
    | while read -r name; do
        basename "$name"
      done
)

if [[ ${#VERSIONS[@]} -eq 0 ]]; then
  echo "sync-engen-app-secrets: no versions listed after add" >&2
  exit 1
fi

NEWEST="${VERSIONS[0]}"
echo "sync-engen-app-secrets: keeping version ${NEWEST} (${KEY_COUNT} keys)"

for ((i = 1; i < ${#VERSIONS[@]}; i++)); do
  ver="${VERSIONS[$i]}"
  echo "sync-engen-app-secrets: destroying older version ${ver}"
  gcloud secrets versions destroy "$ver" --secret="$SECRET_ID" --quiet || true
done
