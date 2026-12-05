"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui";
import { getAppConfigSync } from "@/lib/api/appConfig";

function Unsubscribe() {
  const token = useSearchParams().get("token") || "";
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = `${getAppConfigSync().coreApiUrl}/email/unsubscribe?token=${encodeURIComponent(token)}`;
  useEffect(() => {
    fetch(url).then(async (response) => {
      if (!response.ok) throw new Error("This unsubscribe link is invalid.");
      const data = await response.json() as { category: string };
      setCategory(data.category === "orgInvites" ? "organization invitations" : "comment mentions");
    }).catch((err: Error) => setError(err.message));
  }, [url]);
  async function unsubscribe() {
    setBusy(true);
    try {
      const response = await fetch(url, { method: "POST" });
      if (!response.ok) throw new Error("Could not update your preference. Please try again.");
      setDone(true);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6 py-12">
    <h1 className="text-nb-display font-bold">Email preferences</h1>
    {error && <p role="alert" className="text-nb-danger">{error}</p>}
    {done ? <p>You have unsubscribed from {category} emails.</p> : category ? <>
      <p>Stop receiving {category} emails at this address? Security and verification emails will still be sent.</p>
      <div><Button onClick={() => void unsubscribe()} disabled={busy}>{busy ? "Updating…" : "Unsubscribe"}</Button></div>
    </> : !error && <p>Checking your link…</p>}
  </main>;
}

export default function UnsubscribePage() {
  return <Suspense fallback={<p>Loading…</p>}><Unsubscribe /></Suspense>;
}
