"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, Button, TextField } from "@/components/ui";
import { authClient } from "@/lib/auth/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const urlError = searchParams.get("error") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.SyntheticEvent) {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError("Missing or invalid reset token.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await authClient.resetPassword({ newPassword: password, token });
      if (res?.error) {
        throw new Error(res.error.message || "Failed to reset password");
      }
      setDone(true);
    } catch (err) {
      setError((err as Error).message || "Failed to reset password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-nb-surface-low p-6">
      <div className="w-full max-w-md rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface p-6 shadow-nb-lg">
        <h1 className="mb-2 text-lg font-bold text-nb-on-surface">Reset your password</h1>
        {urlError || !token ? (
          <div className="space-y-4">
            <Alert variant="error">
              {urlError === "INVALID_TOKEN"
                ? "This password reset link is invalid or has expired. Please request a new one."
                : "Missing or invalid password reset link."}
            </Alert>
            <Button variant="primary" size="sm" onClick={() => router.replace("/")}>
              Back to sign in
            </Button>
          </div>
        ) : done ? (
          <div className="space-y-4">
            <Alert variant="success">Your password has been updated. You can now sign in.</Alert>
            <Button variant="primary" size="sm" onClick={() => router.replace("/")}>
              Go to sign in
            </Button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {error && <Alert variant="error">{error}</Alert>}
            <TextField
              label="New password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
            <TextField
              label="Confirm new password"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => router.replace("/")}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
                {busy ? "Resetting…" : "Reset password"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
