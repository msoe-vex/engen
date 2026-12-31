import asyncio
import unittest

from app.llm_context import get_llm_context, redact_credential, set_llm_context


class LlmContextTests(unittest.IsolatedAsyncioTestCase):
    def test_redacts_user_key_from_failure_message(self) -> None:
        self.assertEqual(redact_credential("provider rejected abc123", {"byok": {"apiKey": "abc123"}}), "provider rejected [redacted]")
        self.assertEqual(redact_credential("failure", {}), "failure")

    async def test_concurrent_jobs_keep_credentials_separate(self) -> None:
        ready = asyncio.Event()
        reached = 0

        async def job(key: str) -> dict:
            nonlocal reached
            set_llm_context("byok", {"apiKey": key})
            reached += 1
            if reached == 2:
                ready.set()
            await ready.wait()
            return get_llm_context()

        first, second = await asyncio.gather(job("first"), job("second"))
        self.assertEqual(first["byok"]["apiKey"], "first")
        self.assertEqual(second["byok"]["apiKey"], "second")
        self.assertIsNone(get_llm_context()["byok"])
