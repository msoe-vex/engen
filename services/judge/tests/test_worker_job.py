import unittest

from app.worker_job import parse_worker_job


class WorkerJobTests(unittest.TestCase):
    def test_job_contract(self) -> None:
        valid = [
            {"version": 1, "jobId": "job-123", "orgId": "org_1", "notebookId": "nb-1", "type": "compile"},
            {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "judge"},
            {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "backup.export"},
        ]
        invalid = [
            None,
            {"version": 2, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "compile"},
            {"version": 1, "jobId": "../escape", "orgId": "o", "notebookId": "n", "type": "compile"},
            {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "other"},
            {"version": 1, "jobId": "j", "orgId": "o", "notebookId": "n", "type": "judge", "payload": {"apiKey": "secret"}},
            {"version": 1, "jobId": " j", "orgId": "o", "notebookId": "n", "type": "judge"},
        ]
        for job in valid:
            with self.subTest(job=job):
                self.assertEqual(parse_worker_job(job), job)
        for job in invalid:
            with self.subTest(job=job):
                with self.assertRaises(ValueError):
                    parse_worker_job(job)


if __name__ == "__main__":
    unittest.main()
