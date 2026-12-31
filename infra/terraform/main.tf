terraform {
  required_version = ">= 1.6"
  backend "gcs" {}
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

data "google_project" "project" {}

locals {
  registry = "${var.region}-docker.pkg.dev/${var.project_id}/engineering-notebook"
}

resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "firestore.googleapis.com",
    "storage.googleapis.com",
    "pubsub.googleapis.com",
    "cloudtasks.googleapis.com",
    "cloudscheduler.googleapis.com",
    "secretmanager.googleapis.com",
  ])
  service            = each.key
  disable_on_destroy = false
}

resource "google_firestore_database" "database" {
  project     = var.project_id
  name        = "(default)"
  location_id = var.region
  type        = "FIRESTORE_NATIVE"

  depends_on = [google_project_service.apis]
}

resource "google_firestore_index" "verification_identifier_created_at" {
  project    = var.project_id
  database   = google_firestore_database.database.name
  collection = "verification"

  fields {
    field_path = "identifier"
    order      = "ASCENDING"
  }

  fields {
    field_path = "createdAt"
    order      = "DESCENDING"
  }

  fields {
    field_path = "__name__"
    order      = "DESCENDING"
  }
}

resource "google_artifact_registry_repository" "repo" {
  location      = var.region
  repository_id = "engineering-notebook"
  format        = "DOCKER"
  depends_on    = [google_project_service.apis]

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "1s"
    }
  }

  cleanup_policies {
    id     = "keep-recent-tagged"
    action = "KEEP"
    most_recent_versions {
      keep_count = 1
    }
  }
}

resource "google_storage_bucket" "notebook_assets" {
  name                        = "${var.project_id}-notebook-assets"
  location                    = var.region
  uniform_bucket_level_access = true
  depends_on                  = [google_project_service.apis]

  lifecycle_rule {
    condition {
      age = 1
    }
    action {
      type = "AbortIncompleteMultipartUpload"
    }
  }

  cors {
    origin          = var.app_domain != "" ? ["https://${var.app_domain}", "http://localhost:3000"] : ["http://localhost:3000"]
    method          = ["GET", "PUT", "HEAD", "OPTIONS"]
    response_header = ["Content-Type", "Content-Length", "ETag"]
    max_age_seconds = 3600
  }
}

# Values are written by scripts/cd/sync-engen-app-secrets.sh (deployment) — Terraform owns
# the secret shell, IAM, and Cloud Run APP_SECRETS_JSON mounts only.
resource "google_secret_manager_secret" "app_secrets" {
  secret_id = "engen-app-secrets"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

# Secret / Pub/Sub / run IAM for per-service SAs lives in iam.tf (#47 S3).

resource "google_pubsub_topic" "compile_jobs" {
  name       = "notebook-jobs-compile"
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "judge_jobs" {
  name       = "notebook-jobs-judge"
  depends_on = [google_project_service.apis]
}

# #47 S8 — dead-letter topics (terminal). Push to Core fails the job; never re-dispatch.
resource "google_pubsub_topic" "compile_jobs_dlq" {
  name       = "notebook-jobs-compile-dlq"
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "judge_jobs_dlq" {
  name       = "notebook-jobs-judge-dlq"
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic_iam_member" "compile_dlq_pubsub_publisher" {
  topic  = google_pubsub_topic.compile_jobs_dlq.name
  role   = "roles/pubsub.publisher"
  member = local.pubsub_service_agent
}

resource "google_pubsub_topic_iam_member" "judge_dlq_pubsub_publisher" {
  topic  = google_pubsub_topic.judge_jobs_dlq.name
  role   = "roles/pubsub.publisher"
  member = local.pubsub_service_agent
}

resource "google_pubsub_subscription" "compile_jobs" {
  name                 = "notebook-jobs-compile-worker"
  topic                = google_pubsub_topic.compile_jobs.name
  ack_deadline_seconds = 600
  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.compile_jobs_dlq.id
    max_delivery_attempts = 5
  }
  push_config {
    push_endpoint = "${google_cloud_run_v2_service.compile.uri}/pubsub"
    oidc_token {
      service_account_email = google_service_account.run["pubsub_push"].email
    }
  }
}

resource "google_pubsub_subscription" "judge_jobs" {
  name                 = "notebook-jobs-judge-worker"
  topic                = google_pubsub_topic.judge_jobs.name
  ack_deadline_seconds = 600
  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.judge_jobs_dlq.id
    max_delivery_attempts = 5
  }
  push_config {
    push_endpoint = "${google_cloud_run_v2_service.judge.uri}/pubsub"
    oidc_token {
      service_account_email = google_service_account.run["pubsub_push"].email
    }
  }
}

# Pub/Sub forwarder must subscribe to the primary subscription to move messages to DLQ.
resource "google_pubsub_subscription_iam_member" "compile_forwarder_subscriber" {
  subscription = google_pubsub_subscription.compile_jobs.name
  role         = "roles/pubsub.subscriber"
  member       = local.pubsub_service_agent
}

resource "google_pubsub_subscription_iam_member" "judge_forwarder_subscriber" {
  subscription = google_pubsub_subscription.judge_jobs.name
  role         = "roles/pubsub.subscriber"
  member       = local.pubsub_service_agent
}

resource "google_pubsub_subscription" "compile_jobs_dlq" {
  name                 = "notebook-jobs-compile-dlq-core"
  topic                = google_pubsub_topic.compile_jobs_dlq.name
  ack_deadline_seconds = 60
  push_config {
    push_endpoint = "${google_cloud_run_v2_service.core.uri}/internal/jobs/dead-letter"
    oidc_token {
      service_account_email = google_service_account.run["pubsub_push"].email
      audience              = "engen-core-dead-letter"
    }
  }
}

resource "google_pubsub_subscription" "judge_jobs_dlq" {
  name                 = "notebook-jobs-judge-dlq-core"
  topic                = google_pubsub_topic.judge_jobs_dlq.name
  ack_deadline_seconds = 60
  push_config {
    push_endpoint = "${google_cloud_run_v2_service.core.uri}/internal/jobs/dead-letter"
    oidc_token {
      service_account_email = google_service_account.run["pubsub_push"].email
      audience              = "engen-core-dead-letter"
    }
  }
}

resource "google_cloud_run_v2_service" "core" {
  name                = "core"
  location            = var.region
  deletion_protection = false
  template {
    service_account = google_service_account.run["core"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 5
    }
    containers {
      image = "${local.registry}/core:${var.image_tag}"
      ports { container_port = 8080 }
      env {
        name  = "GCS_BUCKET"
        value = google_storage_bucket.notebook_assets.name
      }
      env {
        name  = "FIREBASE_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "CORS_ORIGIN"
        value = var.app_domain != "" ? "https://${var.app_domain},http://localhost:3000" : "http://localhost:3000"
      }
      env {
        name  = "PUBLIC_APP_URL"
        value = var.app_domain != "" ? "https://${var.app_domain}" : "http://localhost:3000"
      }
      env {
        name  = "NOTIFICATION_PROVIDER"
        value = "resend"
      }
      env {
        name  = "RESEND_FROM"
        value = "ENGen <engen@msoevex.com>"
      }
      env {
        name  = "PUBSUB_PUSH_SERVICE_ACCOUNT"
        value = google_service_account.run["pubsub_push"].email
      }
      env {
        # Must match oidc_token.audience on DLQ push subscriptions (#47 S8).
        name  = "PUBSUB_OIDC_AUDIENCE"
        value = "engen-core-dead-letter"
      }
      env {
        name  = "CLOUD_TASKS_PROJECT"
        value = var.project_id
      }
      env {
        name  = "CLOUD_TASKS_LOCATION"
        value = var.region
      }
      env {
        name  = "CLOUD_TASKS_SERVICE_ACCOUNT"
        value = google_service_account.run["tasks"].email
      }
      env {
        name  = "CLOUD_TASKS_OIDC_AUDIENCE"
        value = "engen-cloud-tasks"
      }
      env {
        name  = "CLOUD_TASKS_QUEUE_COMPILE"
        value = google_cloud_tasks_queue.compile.name
      }
      env {
        name  = "CLOUD_TASKS_QUEUE_JUDGE"
        value = google_cloud_tasks_queue.judge.name
      }
      env {
        name  = "CLOUD_TASKS_QUEUE_BACKUP"
        value = google_cloud_tasks_queue.backup.name
      }
      env {
        name  = "JOB_CREDENTIAL_PROJECT"
        value = var.project_id
      }
      env {
        name  = "SCHEDULER_SERVICE_ACCOUNT"
        value = google_service_account.run["scheduler"].email
      }
      env {
        name  = "SCHEDULER_OIDC_AUDIENCE"
        value = "engen-core-scheduler"
      }
      env {
        name  = "JOB_DISPATCH"
        value = var.job_dispatch
      }
      # Deterministic URLs avoid a dependency cycle with the workers' CORE_API_URL.
      dynamic "env" {
        for_each = toset(["compile", "judge", "backup"])
        content {
          name  = "${upper(env.value)}_WORKER_URL"
          value = "https://${env.value}-${data.google_project.project.number}.${var.region}.run.app"
        }
      }
      env {
        name = "APP_SECRETS_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app_secrets.secret_id
            version = "latest"
          }
        }
      }
    }
  }
  depends_on = [google_project_service.apis, google_secret_manager_secret_iam_member.run_secret_accessor]
}

resource "google_cloud_run_v2_service" "collab" {
  name                = "collab"
  location            = var.region
  deletion_protection = false
  template {
    service_account = google_service_account.run["collab"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }
    containers {
      image = "${local.registry}/collab:${var.image_tag}"
      ports { container_port = 1234 }
      env {
        name  = "CORE_API_URL"
        value = google_cloud_run_v2_service.core.uri
      }
      env {
        name  = "FIREBASE_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "CORS_ORIGIN"
        value = var.app_domain != "" ? "https://${var.app_domain},http://localhost:3000" : "http://localhost:3000"
      }
      env {
        name  = "PUBLIC_APP_URL"
        value = var.app_domain != "" ? "https://${var.app_domain}" : "http://localhost:3000"
      }
      env {
        name = "APP_SECRETS_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app_secrets.secret_id
            version = "latest"
          }
        }
      }
    }
  }
  depends_on = [google_project_service.apis, google_secret_manager_secret_iam_member.run_secret_accessor]
}

resource "google_cloud_run_v2_service" "compile" {
  name                = "compile"
  location            = var.region
  deletion_protection = false
  custom_audiences    = ["engen-cloud-tasks"]
  template {
    service_account = google_service_account.run["compile"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }
    timeout = "600s"
    containers {
      image = "${local.registry}/compile:${var.image_tag}"
      ports { container_port = 8090 }
      resources {
        limits = {
          cpu    = "2"
          memory = "2Gi"
        }
      }
      env {
        name  = "CORE_API_URL"
        value = google_cloud_run_v2_service.core.uri
      }
      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }
      env {
        name  = "COMPILE_MODE"
        value = "server"
      }
      env {
        name  = "CLOUD_TASKS_SERVICE_ACCOUNT"
        value = google_service_account.run["tasks"].email
      }
      env {
        name  = "CLOUD_TASKS_OIDC_AUDIENCE"
        value = "engen-cloud-tasks"
      }
      env {
        name = "APP_SECRETS_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app_secrets.secret_id
            version = "latest"
          }
        }
      }
    }
  }
  depends_on = [google_project_service.apis, google_secret_manager_secret_iam_member.run_secret_accessor]
}

resource "google_cloud_run_v2_service" "judge" {
  name                = "judge"
  location            = var.region
  deletion_protection = false
  custom_audiences    = ["engen-cloud-tasks"]
  template {
    service_account = google_service_account.run["judge"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }
    timeout = "600s"
    containers {
      image = "${local.registry}/judge:${var.image_tag}"
      ports { container_port = 8091 }
      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
      }
      env {
        name  = "CORE_API_URL"
        value = google_cloud_run_v2_service.core.uri
      }
      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }
      env {
        name  = "CLOUD_TASKS_SERVICE_ACCOUNT"
        value = google_service_account.run["tasks"].email
      }
      env {
        name  = "CLOUD_TASKS_OIDC_AUDIENCE"
        value = "engen-cloud-tasks"
      }
      env {
        name = "APP_SECRETS_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app_secrets.secret_id
            version = "latest"
          }
        }
      }
    }
  }
  depends_on = [google_project_service.apis, google_secret_manager_secret_iam_member.run_secret_accessor]
}

resource "google_cloud_run_v2_service" "website" {
  name                = "website"
  location            = var.region
  deletion_protection = false
  template {
    service_account = google_service_account.run["website"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 5
    }
    containers {
      image = "${local.registry}/website:${var.image_tag}"
      ports { container_port = 3000 }
      env {
        name  = "NEXT_PUBLIC_APP_URL"
        value = var.app_domain != "" ? "https://${var.app_domain}" : ""
      }
      env {
        name  = "FIREBASE_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "BETTER_AUTH_URL"
        value = var.app_domain != "" ? "https://${var.app_domain}" : ""
      }
      env {
        name  = "CORE_API_URL"
        value = var.core_domain != "" ? "https://${var.core_domain}" : google_cloud_run_v2_service.core.uri
      }
      env {
        name  = "CORE_API_INTERNAL_URL"
        value = google_cloud_run_v2_service.core.uri
      }
      env {
        name  = "COLLAB_WS_URL"
        value = var.collab_domain != "" ? "wss://${var.collab_domain}" : replace(google_cloud_run_v2_service.collab.uri, "https://", "wss://")
      }
      env {
        name  = "GOOGLE_CLIENT_ID"
        value = var.google_client_id
      }
      env {
        name  = "GITHUB_CLIENT_ID"
        value = var.github_client_id
      }
      env {
        name  = "DISCORD_CLIENT_ID"
        value = var.discord_client_id
      }
      env {
        name  = "LINKEDIN_CLIENT_ID"
        value = var.linkedin_client_id
      }
      env {
        name = "APP_SECRETS_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app_secrets.secret_id
            version = "latest"
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.run_secret_accessor]
}

output "website_url" {
  value = google_cloud_run_v2_service.website.uri
}

output "core_url" {
  value = google_cloud_run_v2_service.core.uri
}

output "collab_url" {
  value = google_cloud_run_v2_service.collab.uri
}

# #47 S4 — ACCEPTED RISK (intentional): public invokers on user-facing HTTP.
# Security relies on app-layer bearer auth (Better Auth / Core AuthPort / Collab auth).
# Do NOT grant allUsers on compile or judge — those are Pub/Sub OIDC only (iam.tf).
resource "google_cloud_run_v2_service_iam_member" "website_public" {
  name     = google_cloud_run_v2_service.website.name
  location = google_cloud_run_v2_service.website.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_service_iam_member" "core_public" {
  name     = google_cloud_run_v2_service.core.name
  location = google_cloud_run_v2_service.core.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_service_iam_member" "collab_public" {
  name     = google_cloud_run_v2_service.collab.name
  location = google_cloud_run_v2_service.collab.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_domain_mapping" "website_domain" {
  count    = var.app_domain != "" && !endswith(var.app_domain, ".run.app") ? 1 : 0
  location = var.region
  name     = var.app_domain

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.website.name
  }
}

resource "google_cloud_run_domain_mapping" "core_domain" {
  count    = var.core_domain != "" ? 1 : 0
  location = var.region
  name     = var.core_domain

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.core.name
  }
}

resource "google_cloud_run_domain_mapping" "collab_domain" {
  count    = var.collab_domain != "" ? 1 : 0
  location = var.region
  name     = var.collab_domain

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.collab.name
  }
}

# Better Auth verification composite index (for passkeys and email verification)
resource "google_firestore_index" "verification_query" {
  project    = var.project_id
  collection = "verification"

  fields {
    field_path = "identifier"
    order      = "ASCENDING"
  }

  fields {
    field_path = "createdAt"
    order      = "ASCENDING"
  }

  fields {
    field_path = "id"
    order      = "ASCENDING"
  }

  fields {
    field_path = "__name__"
    order      = "ASCENDING"
  }

  depends_on = [google_project_service.apis]
}
