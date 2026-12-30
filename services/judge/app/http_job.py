"""Authenticated HTTP delivery for one judge job. Success means Core stored a terminal outcome."""

from __future__ import annotations

import asyncio
import os
import re
from typing import Any

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app import core_client
from app.run_job import run_judge_job_safe
from app.worker_job import parse_worker_job

_HEARTBEAT_S = 60
_BEARER = re.compile(r"^Bearer\s+(.+)$", re.I)


def _header(headers: Any, name: str) -> str:
    if not hasattr(headers, "get"):
        return ""
    value = headers.get(name)
    if isinstance(value, list):
        value = value[0] if value else ""
    return str(value or "").strip()


def _verify_tasks_oidc(token: str) -> bool:
    expected = (os.environ.get("CLOUD_TASKS_SERVICE_ACCOUNT") or "").strip()
    audience = (os.environ.get("CLOUD_TASKS_OIDC_AUDIENCE") or "").strip()
    if not expected or not audience:
        return False
    try:
        payload = id_token.verify_oauth2_token(token, google_requests.Request(), audience)
    except Exception:  # noqa: BLE001
        return False
    return bool(payload.get("email_verified") and payload.get("email") == expected)


async def authorize_worker_request(headers: Any, verify_oidc=_verify_tasks_oidc) -> bool:
    secret = (os.environ.get("INTERNAL_SERVICE_SECRET") or "").strip()
    if secret and _header(headers, "x-internal-secret") == secret:
        return True
    if not secret and os.environ.get("NODE_ENV") != "production" and os.environ.get("ALLOW_INSECURE_INTERNAL") == "1":
        return True
    match = _BEARER.match(_header(headers, "authorization"))
    if not match:
        return False
    result = verify_oidc(match.group(1).strip())
    if asyncio.iscoroutine(result):
        return bool(await result)
    return bool(result)


async def run_http_judge_job(body: Any) -> tuple[int, dict[str, Any]]:
    try:
        job = parse_worker_job(body)
    except ValueError:
        return 400, {"error": "invalid worker job"}
    if job["type"] != "judge":
        return 400, {"error": "unsupported job type"}

    try:
        claim = await core_client.claim_judge_job(job["orgId"], job["notebookId"], job["jobId"])
    except Exception as err:  # noqa: BLE001
        return 503, {"error": str(err) or "claim failed"}
    if claim.get("state") == "finished":
        return 200, {"ok": True, "state": "finished"}
    if claim.get("state") == "busy":
        return 409, {"error": "job busy"}
    lease_id = str(claim.get("leaseId") or "")
    if claim.get("state") != "claimed" or not lease_id:
        return 404, {"error": "job not found"}

    payload = claim.get("payload") if isinstance(claim.get("payload"), dict) else {}
    if (payload.get("inference") or "byok") == "byok":
        try:
            payload = {**payload, "byok": await core_client.fetch_job_credentials(
                job["orgId"], job["notebookId"], job["jobId"], lease_id
            )}
        except Exception as err:  # noqa: BLE001
            message = str(err) or "credentials unavailable; resubmit the job"
            token = core_client.payload_lease.set(lease_id)
            try:
                await core_client.fail_judgment(
                    job["orgId"], job["notebookId"], job["jobId"], message,
                    judgment_id=payload.get("judgmentId"),
                    rubric_id=payload.get("rubricId") if payload.get("phase") == "normalize" else None,
                )
            finally:
                core_client.payload_lease.reset(token)
            return 200, {"ok": False, "error": message}

    stop = asyncio.Event()

    async def _heartbeat() -> None:
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=_HEARTBEAT_S)
            except asyncio.TimeoutError:
                await core_client.heartbeat_judge_job(job["orgId"], job["notebookId"], job["jobId"], lease_id)

    beat = asyncio.create_task(_heartbeat())
    try:
        result = await run_judge_job_safe(
            org_id=job["orgId"], notebook_id=job["notebookId"], job_id=job["jobId"],
            payload=payload, lease_id=lease_id,
        )
        return 200, {"ok": bool(result.get("ok")), "jobId": job["jobId"]}
    except Exception as err:  # noqa: BLE001
        await core_client.retry_judge_job(job["orgId"], job["notebookId"], job["jobId"], lease_id)
        return 503, {"error": str(err) or "judge delivery failed"}
    finally:
        stop.set()
        beat.cancel()
        try:
            await beat
        except asyncio.CancelledError:
            pass
