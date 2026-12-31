"use client";

import { useEffect, useRef, useState } from "react";
import { Button, TextField } from "@/components/ui";
import { getAppConfigSync } from "@/lib/api/appConfig";
import { rateLimitMessage } from "@/lib/api/errors";

function Unsubscribe() {
  const tokenRef = useRef<string | null>(null);
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [resendCategory, setResendCategory] = useState("orgInvites");
  const [sent, setSent] = useState(false);
  useEffect(() => {
    const token = tokenRef.current ?? new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    tokenRef.current = token;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    let cancelled = false;
    fetch(`${getAppConfigSync().coreApiUrl}/email/unsubscribe/inspect`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), cache: "no-store", referrerPolicy: "no-referrer",
    }).then(async (response) => {
      if (!response.ok) throw new Error("This unsubscribe link is invalid.");
      const data = await response.json() as { category: string };
      if (!cancelled) setCategory(data.category === "orgInvites" ? "organization invitations" : "comment mentions");
    }).catch((err: Error) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);
  async function unsubscribe() {
    setBusy(true);
    try {
      const response = await fetch(`${getAppConfigSync().coreApiUrl}/email/unsubscribe`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tokenRef.current }), cache: "no-store", referrerPolicy: "no-referrer",
      });
      if (!response.ok) throw new Error("Could not update your preference. Please try again.");
      setDone(true);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function resend(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch(`${getAppConfigSync().coreApiUrl}/email/unsubscribe/resend`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: email.trim(), category: resendCategory }) });
      if (response.status === 429) {
        const body = await response.json().catch(() => ({})) as { retryAfterSec?: number };
        throw new Error(rateLimitMessage(body.retryAfterSec ?? Number(response.headers.get("retry-after"))));
      }
      if (!response.ok) throw new Error("Could not send a new link. Please try again later.");
      setSent(true);
      setError("");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6 py-12">
    <h1 className="text-nb-display font-bold">Email preferences</h1>
    {error && <p role="alert" className="text-nb-danger">{error}</p>}
    {sent ? <p>A new preferences link has been sent. Check your inbox.</p> : done ? <p>You have unsubscribed from {category} emails.</p> : category ? <>
      <p>Stop receiving {category} emails at this address? Security and verification emails will still be sent.</p>
      <div><Button onClick={() => void unsubscribe()} disabled={busy}>{busy ? "Updating…" : "Unsubscribe"}</Button></div>
    </> : error ? <form onSubmit={resend} className="space-y-4">
      <p>Request a new link for your email address and email category.</p>
      <TextField label="Email address" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      <label className="block">Email category
        <select value={resendCategory} onChange={(event) => setResendCategory(event.target.value)} className="ml-2 rounded border p-2">
          <option value="orgInvites">Organization invitations</option><option value="commentMentions">Comment mentions</option>
        </select>
      </label>
      <Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send new link"}</Button>
    </form> : <p>Checking your link…</p>}
    <p className="pt-2 text-sm text-nb-on-surface-variant">
      <a href="/account/preferences" className="font-medium text-nb-primary hover:underline">
        Manage all email preferences
      </a>
    </p>
  </main>;
}

export default function UnsubscribePage() {
  return <Unsubscribe />;
}
