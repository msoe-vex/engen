#!/usr/bin/env python3
"""Close a GitHub issue, remove it from docs/planning/backlog.md and docs/planning/issues/, and verify sync."""

import argparse
import os
import re
import subprocess
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description="Close a GitHub issue and remove it from docs/planning/.")
    parser.add_argument("number", type=int, help="GitHub issue number")
    parser.add_argument("--reason", choices=["completed", "not planned"], default="completed", help="Close reason")
    args = parser.parse_args()

    subprocess.run(["gh", "issue", "close", str(args.number), "--reason", args.reason], check=True)

    backlog_path = os.path.join("docs", "planning", "backlog.md")
    if os.path.exists(backlog_path):
        with open(backlog_path) as f:
            lines = [l for l in f if f"[#{args.number}](" not in l]
        with open(backlog_path, "w") as f:
            f.writelines(lines)

    issues_dir = os.path.join("docs", "planning", "issues")
    if os.path.isdir(issues_dir):
        for fname in os.listdir(issues_dir):
            m = re.match(r"^(\d+)-", fname)
            if m and int(m.group(1)) == args.number:
                os.remove(os.path.join(issues_dir, fname))

    sync_script = os.path.join(os.path.dirname(__file__), "sync_backlog.py")
    subprocess.run([sys.executable, sync_script], check=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
