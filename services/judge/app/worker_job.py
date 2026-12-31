"""Validation for the transport-neutral worker wake-up envelope."""

from typing import Any


def parse_worker_job(value: Any) -> dict[str, Any]:
    fields = {"version", "jobId", "orgId", "notebookId", "type"}
    if not isinstance(value, dict) or set(value) != fields:
        raise ValueError("Invalid worker job")
    if type(value["version"]) is not int or value["version"] != 1 or value["type"] not in ("compile", "judge", "backup.export"):
        raise ValueError("Invalid worker job")
    for key in ("jobId", "orgId", "notebookId"):
        item = value[key]
        if (not isinstance(item, str) or not item or len(item.encode("utf-16-le")) // 2 > 512
                or item.strip() != item or item in (".", "..")
                or any(char == "/" or ord(char) < 32 or ord(char) == 127 for char in item)):
            raise ValueError("Invalid worker job")
    return value
