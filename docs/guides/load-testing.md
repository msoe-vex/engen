# Load Testing & Performance Report

ENGen uses [k6](https://k6.io/) (`scripts/load/load-test.js`) and a Python report generator (`scripts/load/run-load-report.py`) to measure REST (`core`) and WebSocket (`collab`) latency under ramped load. Generated outputs (`k6-summary.json`, `load-report.md`) under `scripts/load/` are gitignored.

## Prerequisites

1. **Install `k6`:**
   ```bash
   sudo snap install k6
   ```
2. **Optional — add your auth token in `scripts/load/.env`:**
   ```env
   TOKEN=<your-bearer-token>
   ORG_ID=<accessible-organization-id>
   NOTEBOOK_ID=<accessible-notebook-id>
   ```
   *(To grab a token: sign in at `https://engen.msoevex.com`, open DevTools → Network, click any `api.engen.msoevex.com` request, and copy the `Authorization: Bearer <token>` value.)*

## Running the Load Test & Generating the Report

- **Run `k6` + generate `scripts/load/load-report.md` (default):**
  ```bash
  python3 scripts/load/run-load-report.py
  ```
- **Run `k6` only:**
  ```bash
  python3 scripts/load/run-load-report.py --mode test
  ```
- **Regenerate `scripts/load/load-report.md` from an existing `scripts/load/k6-summary.json`:**
  ```bash
  python3 scripts/load/run-load-report.py --mode report
  ```
- **Quick 5-second smoke test (1 VU):**
  ```bash
  TOKEN="<your-bearer-token>" k6 run -u 1 -d 5s scripts/load/load-test.js
  ```

## Load Profile (`scripts/load/load-test.js`)

| Stage | Duration | Target VUs |
| --- | --- | --- |
| Warm-up | 15s | 10 |
| Moderate load | 30s | 50 |
| Peak load | 30s | 100 |
| Ramp-down | 15s | 0 |

Each iteration checks `GET /health`. With `TOKEN`, it also reads `/user/me` and `/org`; `ORG_ID` adds the organization and notebook list, and `NOTEBOOK_ID` adds the entry list. IDs must be accessible to the token. Set `TEST_WEBSOCKET=1` to additionally test the Collab handshake. The report includes a latency breakdown for every exercised endpoint. Only use load levels appropriate for the target environment.
