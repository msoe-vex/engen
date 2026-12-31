from __future__ import annotations

import json
from typing import Any

from fastapi import FastAPI, HTTPException, Request

from app.app_secrets import load_app_secrets_from_env
from app.http_job import authorize_worker_request, run_http_judge_job

load_app_secrets_from_env()

app = FastAPI(title="notebook-judge", version="2.0.0")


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
