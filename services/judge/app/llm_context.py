from __future__ import annotations

from contextvars import ContextVar
from typing import Any

_context: ContextVar[dict[str, Any] | None] = ContextVar("judge_llm_context", default=None)


def set_llm_context(inference: str, byok: dict[str, str] | None) -> None:
    _context.set({"inference": inference or "byok", "byok": byok})


def get_llm_context() -> dict[str, Any]:
    return dict(_context.get() or {"inference": "byok", "byok": None})


def redact_credential(message: str, payload: dict[str, Any]) -> str:
    byok = payload.get("byok")
    key = byok.get("apiKey") if isinstance(byok, dict) else None
    return message.replace(key, "[redacted]") if isinstance(key, str) and key else message
