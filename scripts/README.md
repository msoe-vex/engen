# scripts/

`ci/` holds the shared verification checks. `cd/` holds deployment helpers, including the Secret Manager sync before Terraform. `load/` holds the k6 load test and Markdown report generator; generated outputs (`k6-summary.json`, `load-report.md`) are gitignored.
