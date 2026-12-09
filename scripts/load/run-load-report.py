#!/usr/bin/env python3
"""Run k6 load test and generate a Markdown performance report from k6-summary.json."""

import argparse
import datetime
import json
import os
import subprocess

SUMMARY_PATH = "scripts/load/k6-summary.json"
OUT_MD = os.environ.get("OUT_MD", "scripts/load/load-report.md")


def load_dotenv(path: str = "scripts/load/.env") -> None:
    if not os.path.exists(path):
        return
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main() -> None:
    parser = argparse.ArgumentParser(description="Run k6 load test and/or convert summary to Markdown.")
    parser.add_argument(
        "--mode",
        choices=["test", "report", "both"],
        default="both",
        help="Run only the k6 test, only convert k6-summary.json to Markdown, or both (default: both).",
    )
    args = parser.parse_args()

    load_dotenv()
    if args.mode in ("test", "both"):
        print("Running k6 load test...")
        subprocess.run(
            ["k6", "run", "--summary-export", SUMMARY_PATH, "scripts/load/load-test.js"],
            check=True,
        )
    if args.mode == "test":
        return

    with open(SUMMARY_PATH) as f:
        summary = json.load(f)

    metrics = summary.get("metrics", {})
    http_reqs = metrics.get("http_reqs", {})
    http_failed = metrics.get("http_req_failed", {})
    http_dur = metrics.get("http_req_duration", {})
    ws_conn = metrics.get("ws_connecting", {})
    vus_max = metrics.get("vus_max", {})
    checks = summary.get("root_group", {}).get("checks", [])

    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lines = [
        "# Load Test Performance Report",
        "",
        f"Generated: `{now}`",
        "",
        "## Summary",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Total HTTP Requests | {int(http_reqs.get('count', 0)):,} |",
        f"| Throughput | {http_reqs.get('rate', 0):.2f} req/s |",
        f"| Failed Requests | {http_failed.get('rate', 0) * 100:.2f}% |",
        f"| Max Virtual Users (VUs) | {int(vus_max.get('max', 0))} |",
        "",
        "## HTTP Request Latency (`http_req_duration`)",
        "",
        "| Percentile / Stat | Latency (ms) |",
        "| --- | --- |",
    ]
    for key, label in [("min", "Min"), ("avg", "Average"), ("med", "Median (p50)"), ("p(90)", "p90"), ("p(95)", "p95"), ("max", "Max")]:
        lines.append(f"| {label} | {http_dur.get(key, 0):.2f} ms |")

    endpoint_metrics = [(name.removeprefix("endpoint_").removesuffix("_ms"), values)
                        for name, values in sorted(metrics.items())
                        if name.startswith("endpoint_") and name.endswith("_ms") and "avg" in values]
    if endpoint_metrics:
        lines += ["", "## Endpoint Latency", "", "| Endpoint | Average (ms) | p95 (ms) | Maximum (ms) |", "| --- | --- | --- | --- |"]
        for name, values in endpoint_metrics:
            lines.append(f"| {name} | {values.get('avg', 0):.2f} | {values.get('p(95)', 0):.2f} | {values.get('max', 0):.2f} |")

    if ws_conn:
        lines += [
            "",
            "## WebSocket Handshake Latency (`ws_connecting`)",
            "",
            "| Percentile / Stat | Latency (ms) |",
            "| --- | --- |",
        ]
        for key, label in [("min", "Min"), ("avg", "Average"), ("med", "Median (p50)"), ("p(90)", "p90"), ("p(95)", "p95"), ("max", "Max")]:
            lines.append(f"| {label} | {ws_conn.get(key, 0):.2f} ms |")

    if checks:
        check_items = checks.values() if isinstance(checks, dict) else checks
        lines += [
            "",
            "## Checks",
            "",
            "| Check | Passes | Fails |",
            "| --- | --- | --- |",
        ]
        for c in check_items:
            lines.append(f"| `{c.get('name')}` | {c.get('passes', 0):,} | {c.get('fails', 0):,} |")

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")

    print(f"Saved Markdown report to {OUT_MD}")


if __name__ == "__main__":
    main()
