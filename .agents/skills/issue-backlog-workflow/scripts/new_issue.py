#!/usr/bin/env python3
"""Create a GitHub issue with a P0-P5 label, generate docs/planning/issues/<num>-<slug>.md, and add it to backlog.md."""

import argparse
import os
import re
import subprocess
import sys


def slugify(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:50].strip("-")


def main() -> int:
    parser = argparse.ArgumentParser(description="Create a GitHub issue and add it to docs/planning/.")
    parser.add_argument("--title", required=True, help="Issue title")
    parser.add_argument("--priority", required=True, choices=["P0", "P1", "P2", "P3", "P4", "P5"], help="Priority label")
    parser.add_argument("--body", default="", help="Issue description")
    args = parser.parse_args()

    url = subprocess.check_output(
        ["gh", "issue", "create", "--title", args.title, "--body", args.body or args.title, "--label", args.priority],
        text=True,
    ).strip()
    m = re.search(r"/issues/(\d+)$", url)
    if not m:
        print(f"Could not parse issue number from: {url}", file=sys.stderr)
        return 1
    num = m.group(1)

    issues_dir = os.path.join("docs", "planning", "issues")
    os.makedirs(issues_dir, exist_ok=True)
    fname = f"{num}-{slugify(args.title)}.md"
    fpath = os.path.join(issues_dir, fname)
    with open(fpath, "w") as f:
        f.write(
            f"# #{num} — {args.title}\n\n"
            f"- **GitHub Issue:** {url}\n"
            f"- **Priority:** {args.priority}\n"
            f"- **Status:** Open\n\n"
            f"## Details\n{args.body or args.title}\n"
        )

    backlog_path = os.path.join("docs", "planning", "backlog.md")
    row = f"| [#{num}]({url}) | {args.title} | [{fname}](./issues/{fname}) |"
    with open(backlog_path) as f:
        content = f.read()

    pattern = rf"(## {args.priority}\b[^\n]*\n\|[^\n]*\n\|[^\n]*\n)"
    if re.search(pattern, content):
        content = re.sub(pattern, rf"\1{row}\n", content, count=1)
    else:
        content = content.rstrip() + f"\n\n## {args.priority}\n| Issue | Title | Details |\n| --- | --- | --- |\n{row}\n"

    with open(backlog_path, "w") as f:
        f.write(content)

    print(f"Created {url}, wrote {fpath}, and added to {backlog_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
