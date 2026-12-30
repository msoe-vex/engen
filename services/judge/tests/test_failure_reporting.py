import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch


def load_client(fake_httpx: types.ModuleType):
    path = Path(__file__).resolve().parents[1] / "app" / "core_client.py"
    spec = importlib.util.spec_from_file_location("judge_test_core_client", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"httpx": fake_httpx}):
        spec.loader.exec_module(module)
    return module


class FailureReportingTests(unittest.IsolatedAsyncioTestCase):
    def fake_client(self, outcome: str):
        fake_httpx = types.ModuleType("httpx")
        fake_httpx.Timeout = lambda *_args, **_kwargs: None

        class Response:
            def raise_for_status(self):
                if outcome == "rejected":
                    raise RuntimeError("Core rejected failure report")

        class Client:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                if outcome == "unavailable":
                    raise OSError("Core unavailable")
                return Response()

        fake_httpx.AsyncClient = Client
        return load_client(fake_httpx)

    async def test_requires_core_to_accept_failure(self):
        client = self.fake_client("ok")
        await client.fail_judgment("org", "notebook", "job", "failed")

    async def test_propagates_rejected_or_unavailable_reports(self):
        for outcome in ("rejected", "unavailable"):
            with self.subTest(outcome=outcome):
                client = self.fake_client(outcome)
                with self.assertRaises((RuntimeError, OSError)):
                    await client.fail_judgment("org", "notebook", "job", "failed")
