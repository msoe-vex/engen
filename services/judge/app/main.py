from __future__ import annotations

import base64
import json
import time
from typing import Any

from fastapi import FastAPI, HTTPException, Request

from app.app_secrets import load_app_secrets_from_env
from app.http_job import authorize_worker_request, run_http_judge_job
from app.run_job import run_judge_job_safe

load_app_secrets_from_env()

app = FastAPI(title="notebook-judge", version="2.0.0")


# shortcut: production still pushes Pub/Sub here; delete after Cloud Tasks cutover (#96).
@app.post("/pubsub")
async def pubsub_push(request: Request) -> dict[str, Any]:
    envelope = await request.json()
    raw_b64 = ((envelope or {}).get("message") or {}).get("data")
    if not raw_b64:
        raise HTTPException(status_code=400, detail="missing pubsub message.data")
    body = json.loads(base64.b64decode(raw_b64).decode("utf8"))
    org_id = str(body.get("orgId") or "").strip()
    notebook_id = str(body.get("notebookId") or "").strip()
    job_id = str(body.get("jobId") or "").strip() or f"job-{int(time.time())}"
    if not org_id or not notebook_id:
        raise HTTPException(status_code=400, detail="orgId and notebookId required")
    await run_judge_job_safe(
        org_id=org_id,
        notebook_id=notebook_id,
        job_id=job_id,
        payload=body.get("payload") or {},
    )
    return {"ok": True, "jobId": job_id}


@app.post("/internal/jobs/run")
async def run_job(request: Request) -> dict[str, Any]:
    if not await authorize_worker_request(request.headers):
        raise HTTPException(status_code=403, detail="forbidden")
    body = await request.body()
    if len(body) > 16_384:
        raise HTTPException(status_code=413, detail="request too large")
    try:
        payload = json.loads(body.decode("utf8") or "null")
    except json.JSONDecodeError as err:
        raise HTTPException(status_code=400, detail="invalid worker job") from err
    status, result = await run_http_judge_job(payload)
    if status != 200:
        raise HTTPException(status_code=status, detail=result.get("error") or "judge delivery failed")
    return result


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "service": "judge", "runtime": "python-langgraph"}
