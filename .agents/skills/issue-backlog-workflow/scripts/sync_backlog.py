#!/usr/bin/env python3
"""Check that docs/planning/backlog.md and docs/planning/issues/ are 1:1 with open GitHub issues."""

import json
import os
import re
import subprocess
import sys


def main() -> int:
    raw = subprocess.check_output(
        ["gh", "issue", "list", "--state", "open", "--limit", "200", "--json", "number,title,url,labels"],
        text=True,
    )
    open_issues = {i["number"]: i for i in json.loads(raw)}

    backlog_path = os.path.join("docs", "planning", "backlog.md")
    if not os.path.exists(backlog_path):
        print(f"Missing {backlog_path}", file=sys.stderr)
        return 1

    with open(backlog_path) as f:
        backlog_nums = {int(m) for m in re.findall(r"\[#(\d+)\]\(", f.read())}

    issues_dir = os.path.join("docs", "planning", "issues")
    file_nums = set()
    if os.path.isdir(issues_dir):
        for name in os.listdir(issues_dir):
            m = re.match(r"^(\d+)-", name)
            if m:
                file_nums.add(int(m.group(1)))

    gh_nums = set(open_issues.keys())
    ok = True

    if gh_nums - backlog_nums:
        ok = False
        print("Open GitHub issues missing from backlog.md:", sorted(gh_nums - backlog_nums))
    if backlog_nums - gh_nums:
        ok = False
        print("Closed/unknown issues still in backlog.md:", sorted(backlog_nums - gh_nums))
    if gh_nums - file_nums:
        ok = False
        print("Open GitHub issues missing from docs/planning/issues/:", sorted(gh_nums - file_nums))
    if file_nums - gh_nums:
        ok = False
        print("Closed/unknown issue files still in docs/planning/issues/:", sorted(file_nums - gh_nums))

    if ok:
        print(f"OK: {len(gh_nums)} open GitHub issues are 1:1 in sync with backlog.md and issues/.")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
