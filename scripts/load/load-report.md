# Load Test Performance Report

Generated: `2026-12-08 23:32:51`

## Summary

| Metric | Value |
| --- | --- |
| Total HTTP Requests | 16,284 |
| Throughput | 180.43 req/s |
| Failed Requests | 0.00% |
| Max Virtual Users (VUs) | 100 |

## HTTP Request Latency (`http_req_duration`)

| Percentile / Stat | Latency (ms) |
| --- | --- |
| Min | 26.72 ms |
| Average | 77.33 ms |
| Median (p50) | 63.88 ms |
| p90 | 122.64 ms |
| p95 | 174.63 ms |
| Max | 624.81 ms |

## Endpoint Latency

| Endpoint | Average (ms) | p95 (ms) | Maximum (ms) |
| --- | --- | --- | --- |
| health | 65.52 | 162.38 | 411.26 |
| orgs | 85.73 | 183.58 | 624.81 |
| user | 80.74 | 173.51 | 622.15 |

## Checks

| Check | Passes | Fails |
| --- | --- | --- |
| `health 200` | 5,428 | 0 |
| `user 200` | 5,428 | 0 |
| `orgs 200` | 5,428 | 0 |
