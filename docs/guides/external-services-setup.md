# External Services, GCP & Deployment Setup Guide

This guide covers setting up the Google Cloud Platform (GCP) infrastructure, custom domain with SSL, and Social Login OAuth applications required to run **Engineering Notebook** locally and in production.

> **Need help?** If you run into any issues or need access to existing developer apps, reach out to **Andrew Needham** at `aneedham0577@gmail.com`.

---

## 1. Overview & Architecture

To keep idle hosting costs at **$0/month**, all 6 services run on **Cloud Run** with automatic scale-to-zero (`min-instances: 0`):

| Service | Source | Role | Public Access |
| :--- | :--- | :--- | :--- |
| `website` | `website/Dockerfile` | Next.js UI + Better Auth | Yes (`allUsers`) |
| `core` | `services/core/Dockerfile` | Fastify API, RBAC, Metadata & Storage authority | Yes (`allUsers`) |
| `collab` | `services/collab/Dockerfile` | Hocuspocus Yjs WebSocket server | Yes (`allUsers`) |
| `compile` | `services/compile/Dockerfile` | LaTeX / LuaLaTeX PDF compiler worker | No (Pub/Sub OIDC today; Cloud Tasks OIDC after cutover) |
| `judge` | `services/judge/Dockerfile` | Python / LangGraph rubric & grading worker | No (Pub/Sub OIDC today; Cloud Tasks OIDC after cutover) |
| `backup` | `services/backup/Dockerfile` | Backup export/import worker | No (Cloud Tasks OIDC after cutover) |

### Supporting GCP Managed Resources
1. **Artifact Registry:** Docker repository storing container images for all 6 services.
2. **Firestore (Native mode):** Primary metadata store (`user`, `session`, `account`, `org`, `notebook`, `entry`, etc.).
3. **Cloud Storage (GCS):** Private bucket for TipTap JSON documents, Yjs snapshots, image assets, compiled PDFs, and rubric sources.
4. **Pub/Sub:** Topics and push subscriptions (`notebook-jobs-compile` and `notebook-jobs-judge`) stay in place for rollback until Cloud Tasks cutover is verified.
5. **Cloud Tasks / Scheduler:** Queues `compile`, `judge`, and `backup`, plus a minutely outbox reconcile job that exists when deploys use `JOB_DISPATCH=tasks`.
6. **Secret Manager:** One app secret (`engen-app-secrets`) holding a JSON object of discrete env keys. CI assembles it from separate GitHub Environment secrets via `scripts/cd/sync-engen-app-secrets.sh` (no manual GCP console entry). Core also creates short-lived `judge-job-*` secrets for BYOK on the HTTP/Tasks path. An IAM condition limits Core to that prefix.

---

## 2. One-Time GCP Bootstrap & Workload Identity

We use keyless **Workload Identity Federation** so GitHub Actions deploys securely without storing long-lived GCP service account keys in GitHub.

Run the bootstrap script once per GCP project (`dev` and `prod`):
```bash
./infra/terraform/bootstrap-gcp.sh <GCP_PROJECT_ID> <GITHUB_OWNER/GITHUB_REPO>
```

This script:
1. Enables required GCP APIs (`iam`, `sts`, `run`, `firestore`, `storage`, `pubsub`, `secretmanager`, `artifactregistry`). Terraform also enables `cloudtasks` and `cloudscheduler`.
2. Creates the `github-deploy` service account with required IAM roles (`run.admin`, `artifactregistry.admin`, `secretmanager.admin`, `cloudtasks.admin`, `cloudscheduler.admin`, `iam.roleAdmin`, etc.). Rerun it on existing projects; deploy stops early if the Cloud Tasks roles are missing.
3. Creates the Workload Identity Pool and Provider mapped to your GitHub repository.
4. Outputs the exact `GCP_SERVICE_ACCOUNT` and `GCP_WORKLOAD_IDENTITY_PROVIDER` values to paste into your GitHub Environment Secrets.

---

## 3. Custom Domain & DNS Setup (`APP_URL`)

If using a custom domain (e.g. `engen-dev.msoevex.com` or `app.msoevex.com`), Terraform automatically provisions the Cloud Run domain mapping and requests a Google-managed SSL certificate when `APP_URL` is set to a non-`*.run.app` URL.

### Step 1: Verify Domain Ownership in Google Search Console
Google Cloud Run requires proof of domain ownership before allowing any service to bind to it:
1. Open [Google Search Console](https://search.console.google.com/search-console/welcome) (sign in with your Google Account).
2. Add your root domain (e.g. `msoevex.com`) as a **Domain Property**.
3. Add the verification TXT record to your DNS provider (Cloudflare, Namecheap, GoDaddy, Route53, etc.) and click **Verify**. Verifying the root domain covers all current and future subdomains (`engen-dev.msoevex.com`, `app.msoevex.com`, etc.).

### Step 2: Authorize the GitHub Deploy Service Account
1. In Search Console, navigate to **Settings** → **Users and permissions** → **Add user**.
2. Enter your deploy service account email:
   ```
   github-deploy@<PROJECT_ID>.iam.gserviceaccount.com
   ```
3. Set the permission level to **Owner**. This allows Terraform to administer domain mappings on your behalf.

### Step 3: Add the DNS CNAME Records
In your DNS provider, add a `CNAME` record for the website (and optionally `core` and `collab` subdomains):
- **Type:** `CNAME`
- **Name / Host:** `engen-dev` (and optionally `api.engen-dev`, `collab.engen-dev`)
- **Target / Value:** `ghs.googlehosted.com`
- **Proxy Status:** DNS Only / Gray Cloud (if using Cloudflare, turn proxy OFF until Google's certificate is issued).

To enable custom subdomains for `core` and `collab`, pass `core_domain` and `collab_domain` to Terraform (e.g. `api.engen-dev.msoevex.com`, `collab.engen-dev.msoevex.com` via `terraform.tfvars` or `-var`).

> [!TIP]
> If domain verification is pending, set `APP_URL` to your Cloud Run URL (`https://website-<hash>-uc.a.run.app`). Terraform will skip domain mapping and deploy all services immediately.

---

## 4. Social Login OAuth Apps

Authentication is powered by **Better Auth** on the Next.js `website` service. Create developer apps for each provider using these callback URL patterns:

- **Local development:** `http://localhost:3000/api/auth/callback/<provider>`
- **Production / Dev Cloud:** `https://<your-custom-domain>/api/auth/callback/<provider>`

### Google (GCP OAuth 2.0)
1. Open **Google Cloud Console → APIs & Services → Credentials**.
2. Create an **OAuth 2.0 Client ID** (Type: **Web application**).
3. **Authorized JavaScript origins:**
   - `http://localhost:3000`
   - `https://<your-custom-domain>`
4. **Authorized redirect URIs:**
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<your-custom-domain>/api/auth/callback/google`
5. Save `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### GitHub
1. Open **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**.
2. **Homepage URL:** `http://localhost:3000` (or `https://<your-custom-domain>`).
3. **Authorization callback URL:**
   - `http://localhost:3000/api/auth/callback/github` (use a dedicated app for production with `https://<your-custom-domain>/api/auth/callback/github`).
4. Save `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

### Discord
1. Open **Discord Developer Portal → Applications → OAuth2**.
2. **Redirects:**
   - `http://localhost:3000/api/auth/callback/discord`
   - `https://<your-custom-domain>/api/auth/callback/discord`
3. Save `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.

### LinkedIn
1. Open **LinkedIn Developer Portal → My Apps → Auth**.
2. Under **Products**, enable **Sign In with LinkedIn using OpenID Connect**.
3. **Authorized redirect URLs:**
   - `http://localhost:3000/api/auth/callback/linkedin`
   - `https://<your-custom-domain>/api/auth/callback/linkedin`
4. Save `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.

---

## 5. GitHub Environments, Secrets & Variables

We use **GitHub Environments (`dev` and `prod`)** as the single source of truth for deployment credentials:

- **`dev` branch** → Deploys to `dev` environment (`engen-dev`)
- **`main` branch** → Deploys to `prod` environment (`engen-prod`)

### Environment Secrets (**Settings → Environments → `<env>` → Secrets**)

| Secret Name | Description |
| :--- | :--- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Output from `bootstrap-gcp.sh` |
| `GCP_SERVICE_ACCOUNT` | Output from `bootstrap-gcp.sh` (`github-deploy@...`) |
| `BETTER_AUTH_SECRET` | 32+ char random string (`openssl rand -base64 32`) |
| `INTERNAL_SERVICE_SECRET` | 32+ char shared secret (`openssl rand -base64 32`) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `OAUTH_GITHUB_CLIENT_SECRET` | GitHub OAuth client secret (renamed to avoid `GITHUB_` prefix) |
| `DISCORD_CLIENT_SECRET` | Discord OAuth client secret |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn OAuth client secret |
| `RESEND_API_KEY` | Resend API key for transactional email |

> [!NOTE]
> Keep these as **separate** GitHub Environment secrets (do not collapse them into one GitHub secret). On deploy, `scripts/cd/sync-engen-app-secrets.sh` assembles a JSON payload (omitting empty keys), writes Secret Manager `engen-app-secrets`, and destroys older versions so only one SM version remains. Cloud Run mounts that secret as `APP_SECRETS_JSON`. You do not need to enter values in the GCP Console.

### Environment Variables (**Settings → Environments → `<env>` → Variables**)

| Variable Name | Example Value | Description |
| :--- | :--- | :--- |
| `GCP_PROJECT_ID` | `engen-dev` | Target GCP project ID |
| `GCP_REGION` | `us-central1` | Cloud Run and Artifact Registry region |
| `APP_URL` | `https://engen-dev.msoevex.com` | Base public URL (must include `https://`) |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` | Google OAuth Client ID |
| `OAUTH_GITHUB_CLIENT_ID` | `...` | GitHub OAuth Client ID |
| `DISCORD_CLIENT_ID` | `...` | Discord OAuth Client ID |
| `LINKEDIN_CLIENT_ID` | `...` | LinkedIn OAuth Client ID |
| `JOB_DISPATCH` | unset (`tasks`) | Optional override: `pubsub` or `tasks`. Unset deploys use Cloud Tasks. See the [cutover runbook](../ops/runbooks/job-dispatch-cutover.md) |

---

## 6. CI/CD & Deployment Workflow

The deployment workflow (`.github/workflows/deploy.yml`) is fully automated on git push:

**First deployment of the Collab lease:** Use a maintenance window. Have editors save and keep their tabs open, block new external Collab connections, and wait for all existing WebSockets on the old revision to end before deploying Core and Collab together. Verify that no old Collab or Core revision can receive traffic before allowing editors to reconnect. Old revisions do not enforce the lease and must not overlap with the new revisions. Rollback to a pre-lease revision requires the same coordinated downtime. Keep a GCS backup before the cutover; see the [Collab runbook](../ops/runbooks/incident-collab.md).

```mermaid
flowchart TD
    Push["git push origin dev / main"] --> Prep["1. prep-registry: Ensure Artifact Registry & TF state bucket"]
    Prep --> Build["2. build-images: 5-way parallel matrix build with GHA layer caching"]
    subgraph BuildWorkers [Parallel Docker Builds]
        W1[website]
        W2[core]
        W3[collab]
        W4[compile - LuaLaTeX]
        W5[judge - LangGraph]
    end
    Build --> BuildWorkers
    BuildWorkers --> Deploy["3. deploy: cd/sync-engen-app-secrets.sh then terraform apply"]
    Deploy --> CloudRun["Cloud Run services updated + Domain Mapping + SSL verified"]
```

1. **`prep-registry`**: Initializes the Terraform state bucket in GCS and ensures Artifact Registry exists.
2. **`build-images`**: Runs 5 parallel runners using `docker/build-push-action` with GitHub Actions cache (`type=gha`), speeding up builds from ~15 minutes to under 2 minutes.
3. **`deploy`**: Runs `scripts/cd/sync-engen-app-secrets.sh` (assemble JSON → `engen-app-secrets` version → prune older versions), then `terraform apply` for IAM + `APP_SECRETS_JSON` mounts. Terraform does not write secret *values*.


## Email (Resend)

Transactional emails (organization invites, email verification, and 2FA OTP codes) are sent from `ENGen <engen@msoevex.com>` via [Resend](https://resend.com).

1. **Create a Resend API key** in the Resend dashboard and add it as a GitHub Environment secret named `RESEND_API_KEY` (assembled into `engen-app-secrets` JSON by `scripts/cd/sync-engen-app-secrets.sh`).
2. **Verify `msoevex.com` in Resend** by adding the DNS records Resend provides (DKIM `TXT` / `CNAME`, SPF `TXT`, and `MX` for bounce handling) in Squarespace Domains → DNS Settings.
3. **Runtime env vars**:
   - `NOTIFICATION_PROVIDER=resend` (`core`, plain env from Terraform)
   - `RESEND_FROM="ENGen <engen@msoevex.com>"` (`core`, plain env from Terraform)
   - `RESEND_API_KEY` (expanded from `APP_SECRETS_JSON` on Core)
