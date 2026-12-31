import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from app.run_job import run_judge_job_safe
from app.http_job import authorize_worker_request, run_http_judge_job


class HttpJobTests(unittest.IsolatedAsyncioTestCase):
    async def test_auth(self) -> None:
        with patch.dict("os.environ", {"INTERNAL_SERVICE_SECRET": "secret"}, clear=False):
            self.assertFalse(await authorize_worker_request({}))
            self.assertTrue(await authorize_worker_request({"x-internal-secret": "secret"}))
            self.assertTrue(await authorize_worker_request({"authorization": "Bearer good"}, verify_oidc=lambda token: token == "good"))
            self.assertFalse(await authorize_worker_request({"authorization": "Bearer bad"}, verify_oidc=lambda _token: False))

    async def test_rejects_invalid_envelope(self) -> None:
        status, body = await run_http_judge_job({"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "compile"})
        self.assertEqual(status, 400)
        self.assertEqual(body["error"], "unsupported job type")

    async def test_finished_claim_does_not_run(self) -> None:
        with patch("app.http_job.core_client.claim_judge_job", AsyncMock(return_value={"state": "finished"})):
            status, body = await run_http_judge_job(
                {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "judge"}
            )
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "finished")

    async def test_byok_credentials_are_fetched_and_not_required_on_envelope(self) -> None:
        run = AsyncMock(return_value={"ok": True})
        with patch("app.http_job.core_client.claim_judge_job", AsyncMock(return_value={
            "state": "claimed", "leaseId": "lease", "payload": {"phase": "score", "rubricId": "r", "judgmentId": "g", "inference": "byok"},
        })), patch("app.http_job.core_client.fetch_job_credentials", AsyncMock(return_value={
            "provider": "openai", "apiKey": "secret-key", "model": "model",
        })) as creds, patch("app.http_job.run_judge_job_safe", run), patch(
            "app.http_job.core_client.heartbeat_judge_job", AsyncMock(return_value=True)
        ):
            status, body = await run_http_judge_job(
                {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "judge"}
            )
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        creds.assert_awaited_once()
        payload = run.await_args.kwargs["payload"]
        self.assertEqual(payload["byok"]["apiKey"], "secret-key")
        self.assertEqual(run.await_args.kwargs["lease_id"], "lease")

    async def test_job_over_budget_is_recorded_as_failed(self) -> None:
        async def hang(**_kwargs):
            await asyncio.sleep(5)

        with patch("app.run_job.BUDGET_S", 0.01), patch("app.run_job.run_judge_job", hang), patch(
            "app.run_job.core_client.fail_judgment", AsyncMock()
        ) as fail:
            result = await run_judge_job_safe(org_id="o", notebook_id="n", job_id="j", payload={"phase": "score"}, lease_id="l")
        self.assertFalse(result["ok"])
        self.assertIn("took too long", fail.await_args.args[3])


if __name__ == "__main__":
    unittest.main()
