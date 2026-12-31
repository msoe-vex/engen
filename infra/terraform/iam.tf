# ---------------------------------------------------------------------------
# #47 S3 — Per-service Cloud Run identities (least privilege)
# Replaces the shared Compute Engine default SA for runtime work.
# ---------------------------------------------------------------------------

locals {
  run_sa_ids = {
    core      = "engen-run-core"
    collab    = "engen-run-collab"
    compile   = "engen-run-compile"
    judge     = "engen-run-judge"
    website   = "engen-run-website"
    backup    = "engen-run-backup"
    tasks     = "engen-cloud-tasks"
    scheduler = "engen-cloud-scheduler"
  }
}

resource "google_service_account" "run" {
  for_each     = local.run_sa_ids
  account_id   = each.value
  display_name = "ENGen ${each.key} runtime"
  depends_on   = [google_project_service.apis]
}

# Core needs signBlob on its own SA to mint GCS V4 signed URLs.
resource "google_service_account_iam_member" "core_token_creator" {
  service_account_id = google_service_account.run["core"].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.run["core"].email}"
}

# Core needs logging.viewer to query Cloud Run logs for /admin/logs.
resource "google_project_iam_member" "core_logging_viewer" {
  project = var.project_id
  role    = "roles/logging.viewer"
  member  = "serviceAccount:${google_service_account.run["core"].email}"
}

# Secret Manager — only SAs that mount APP_SECRETS_JSON.
resource "google_secret_manager_secret_iam_member" "run_secret_accessor" {
  for_each  = toset(["core", "collab", "compile", "judge", "website", "backup"])
  secret_id = google_secret_manager_secret.app_secrets.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run[each.key].email}"
}

# Firestore — Core (and Collab if it ever touches metadata via Admin SDK paths).
resource "google_project_iam_member" "core_datastore_user" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.run["core"].email}"
}

resource "google_project_iam_member" "collab_datastore_user" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.run["collab"].email}"
}

# GCS notebook assets — Core owns object I/O; Collab may touch Yjs blobs via Core today,
# but keep object access on Core only for least privilege (#47 S3).
resource "google_storage_bucket_iam_member" "core_object_admin" {
  bucket = google_storage_bucket.notebook_assets.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.run["core"].email}"
}

resource "google_project_iam_member" "core_tasks_enqueuer" {
  project = var.project_id
  role    = "roles/cloudtasks.enqueuer"
  member  = "serviceAccount:${google_service_account.run["core"].email}"
}

resource "google_service_account_iam_member" "core_act_as_tasks" {
  service_account_id = google_service_account.run["tasks"].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.run["core"].email}"
}

resource "google_cloud_run_v2_service_iam_member" "compile_tasks_invoker" {
  name     = google_cloud_run_v2_service.compile.name
  location = google_cloud_run_v2_service.compile.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.run["tasks"].email}"
}

resource "google_cloud_run_v2_service_iam_member" "judge_tasks_invoker" {
  name     = google_cloud_run_v2_service.judge.name
  location = google_cloud_run_v2_service.judge.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.run["tasks"].email}"
}

resource "google_cloud_run_v2_service_iam_member" "backup_tasks_invoker" {
  name     = google_cloud_run_v2_service.backup.name
  location = google_cloud_run_v2_service.backup.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.run["tasks"].email}"
}

# Short-lived judge BYOK secrets. Creation is authorized on the project, so only
# that permission is unscoped; reading, writing, and deleting cover judge-job-* only.
resource "google_project_iam_custom_role" "job_credentials_create" {
  role_id     = "engenJobCredentialsCreate"
  title       = "ENGen create judge job credentials"
  permissions = ["secretmanager.secrets.create"]
}

resource "google_project_iam_member" "core_job_credentials_create" {
  project = var.project_id
  role    = google_project_iam_custom_role.job_credentials_create.id
  member  = "serviceAccount:${google_service_account.run["core"].email}"
}

resource "google_project_iam_custom_role" "job_credentials" {
  role_id = "engenJobCredentials"
  title   = "ENGen judge job credentials"
  permissions = [
    "secretmanager.secrets.delete",
    "secretmanager.versions.add",
    "secretmanager.versions.access",
  ]
}

resource "google_project_iam_member" "core_job_credentials" {
  project = var.project_id
  role    = google_project_iam_custom_role.job_credentials.id
  member  = "serviceAccount:${google_service_account.run["core"].email}"
  condition {
    title      = "judge-job-secrets-only"
    expression = "resource.name.startsWith(\"projects/${data.google_project.project.number}/secrets/judge-job-\")"
  }
}
