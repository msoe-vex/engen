# Load Test Performance Report

Generated: `2026-11-29 20:55:48`

## Summary

| Metric | Value |
| --- | --- |
| Total HTTP Requests | 4,372 |
| Throughput | 47.99 req/s |
| Failed Requests | 0.00% |
| Max Virtual Users (VUs) | 100 |

## HTTP Request Latency (`http_req_duration`)

| Percentile / Stat | Latency (ms) |
| --- | --- |
| Min | 66.32 ms |
| Average | 87.82 ms |
| Median (p50) | 86.20 ms |
| p90 | 97.86 ms |
| p95 | 103.48 ms |
| Max | 378.67 ms |

## WebSocket Handshake Latency (`ws_connecting`)

| Percentile / Stat | Latency (ms) |
| --- | --- |
| Min | 139.10 ms |
| Average | 170.34 ms |
| Median (p50) | 159.37 ms |
| p90 | 172.47 ms |
| p95 | 178.65 ms |
| Max | 1195.44 ms |

## Checks

| Check | Passes | Fails |
| --- | --- | --- |
| `health 200` | 2,186 | 0 |
| `org 200` | 2,186 | 0 |
| `ws 101` | 2,186 | 0 |
