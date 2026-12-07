# Verify request-log redaction

Core removes query strings and selected secret headers from its own request logs. Unsubscribe links carry their token in a browser fragment, which browsers do not send in HTTP requests; the confirmation API receives the token in a request body that Core does not log. Do not enable email click tracking that rewrites the complete link.

Cloud Run, proxies, and third-party observability tools may emit separate access logs outside Core's logger. For each deployment and sink, use a synthetic test value to verify whether request URLs, query strings, headers, or bodies are retained. Configure the relevant proxy, collector, or sink to omit sensitive fields, and restrict access and retention for any logs that cannot be sanitized. Cloud Run request logs are managed separately; Cloud Logging exclusions can drop matching entries but do not redact fields in an entry. See [Cloud Run logging](https://docs.cloud.google.com/run/docs/logging).

This repository does not establish or verify redaction for every infrastructure log sink. Secondary-email verification accepts tokens only in a browser fragment; old links with query-string tokens no longer work and may remain in historical Cloud Run or proxy logs. Other authentication-provider links and external integrations also need individual review before claiming end-to-end token redaction.

RFC 8058 one-click links are an exception: the email header contains the token in the website endpoint's query string so mail clients can POST without browser JavaScript. Website access logs, Cloud Run, proxies, and email providers may record that URL; restrict access and retention, and verify or exclude the applicable request logs before enabling this feature in production. Never log or share the header URL.
