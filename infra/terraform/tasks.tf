# Cloud Tasks delivery for compile, judge, and backup.

resource "google_cloud_tasks_queue" "compile" {
  name     = "compile"
  location = var.region
  rate_limits {
    max_concurrent_dispatches = 3
  }
  retry_config {
    max_attempts  = 20
    min_backoff   = "1s"
    max_backoff   = "300s"
    max_doublings = 8
  }
  depends_on = [google_project_service.apis]
}

resource "google_cloud_tasks_queue" "judge" {
  name     = "judge"
  location = var.region
  rate_limits {
    max_concurrent_dispatches = 3
  }
  retry_config {
    max_attempts  = 20
    min_backoff   = "1s"
    max_backoff   = "300s"
    max_doublings = 8
  }
  depends_on = [google_project_service.apis]
}

resource "google_cloud_tasks_queue" "backup" {
  name     = "backup"
  location = var.region
  rate_limits {
    max_concurrent_dispatches = 2
  }
  retry_config {
    max_attempts  = 20
    min_backoff   = "1s"
    max_backoff   = "300s"
    max_doublings = 8
  }
  depends_on = [google_project_service.apis]
}

resource "google_cloud_run_v2_service" "backup" {
  name                = "backup"
  location            = var.region
  deletion_protection = false
  custom_audiences    = ["engen-cloud-tasks"]
  template {
    service_account = google_service_account.run["backup"].email
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    timeout = "600s"
    containers {
      image = "${local.registry}/backup:${var.image_tag}"
      ports { container_port = 8092 }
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
        name  = "NODE_ENV"
        value = "production"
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

# count was removed after Cloud Tasks became the only deploy path.
moved {
  from = google_cloud_scheduler_job.reconcile_dispatch[0]
  to   = google_cloud_scheduler_job.reconcile_dispatch
}

resource "google_cloud_scheduler_job" "reconcile_dispatch" {
  name      = "engen-reconcile-dispatch"
  region    = var.region
  schedule  = "* * * * *"
  time_zone = "Etc/UTC"
  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.core.uri}/internal/jobs/reconcile-dispatch"
    oidc_token {
      service_account_email = google_service_account.run["scheduler"].email
      audience              = "engen-core-scheduler"
    }
  }
  depends_on = [google_project_service.apis]
}
