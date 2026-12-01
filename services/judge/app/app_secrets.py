"""Expand Cloud Run APP_SECRETS_JSON into discrete os.environ keys."""

from __future__ import annotations

import json
import os
from typing import MutableMapping


def load_app_secrets_from_env(
    environ: MutableMapping[str, str] | None = None,
) -> None:
    """
    If APP_SECRETS_JSON is set, parse it and copy string keys into environ.
    Empty / missing JSON is a no-op (local Compose path).
    Non-empty existing env values are not overwritten.
    """
    env: MutableMapping[str, str] = environ if environ is not None else os.environ
    raw = (env.get("APP_SECRETS_JSON") or "").strip()
    if not raw:
        return

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("APP_SECRETS_JSON is not valid JSON") from exc

    if not isinstance(parsed, dict):
        raise ValueError("APP_SECRETS_JSON must be a JSON object")

    for key, value in parsed.items():
        if not isinstance(key, str) or not isinstance(value, str) or value == "":
            continue
        existing = env.get(key)
        if existing:
            continue
        env[key] = value
