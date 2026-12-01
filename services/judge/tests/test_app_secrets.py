import unittest

from app.app_secrets import load_app_secrets_from_env


class LoadAppSecretsTests(unittest.TestCase):
    def test_noop_when_missing_or_empty(self) -> None:
        env = {"INTERNAL_SERVICE_SECRET": "local"}
        load_app_secrets_from_env(env)
        self.assertEqual(env["INTERNAL_SERVICE_SECRET"], "local")
        self.assertNotIn("BETTER_AUTH_SECRET", env)

        env["APP_SECRETS_JSON"] = "   "
        load_app_secrets_from_env(env)
        self.assertNotIn("BETTER_AUTH_SECRET", env)

    def test_expands_json_keys(self) -> None:
        env = {
            "APP_SECRETS_JSON": '{"INTERNAL_SERVICE_SECRET":"from-json","RESEND_API_KEY":"re_x"}'
        }
        load_app_secrets_from_env(env)
        self.assertEqual(env["INTERNAL_SERVICE_SECRET"], "from-json")
        self.assertEqual(env["RESEND_API_KEY"], "re_x")

    def test_does_not_overwrite_existing(self) -> None:
        env = {
            "INTERNAL_SERVICE_SECRET": "compose-wins",
            "APP_SECRETS_JSON": '{"INTERNAL_SERVICE_SECRET":"from-json","BETTER_AUTH_SECRET":"a"}',
        }
        load_app_secrets_from_env(env)
        self.assertEqual(env["INTERNAL_SERVICE_SECRET"], "compose-wins")
        self.assertEqual(env["BETTER_AUTH_SECRET"], "a")

    def test_skips_empty_values(self) -> None:
        env = {
            "APP_SECRETS_JSON": '{"INTERNAL_SERVICE_SECRET":"ok","GOOGLE_CLIENT_SECRET":""}'
        }
        load_app_secrets_from_env(env)
        self.assertEqual(env["INTERNAL_SERVICE_SECRET"], "ok")
        self.assertNotIn("GOOGLE_CLIENT_SECRET", env)

    def test_invalid_json(self) -> None:
        with self.assertRaises(ValueError):
            load_app_secrets_from_env({"APP_SECRETS_JSON": "{bad"})
        with self.assertRaises(ValueError):
            load_app_secrets_from_env({"APP_SECRETS_JSON": '["x"]'})


if __name__ == "__main__":
    unittest.main()
