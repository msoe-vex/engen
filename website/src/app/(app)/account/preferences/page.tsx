"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import SettingsPage from "@/components/pages/SettingsPage";
import { FormSection, Switch } from "@/components/ui";
import { cloudApi } from "@/lib/api/api";

export default function AccountPreferencesPage() {
  const router = useRouter();
  const [preferences, setPreferences] = useState<{ orgInvites: boolean; commentMentions: boolean } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    cloudApi
      .getEmailPreferences()
      .then(setPreferences)
      .catch((err: Error) => {
        const msg = err.message || "";
        setError(
          msg.includes("403") || msg.includes("verified email")
            ? "Verify your email address to manage email preferences."
            : msg
        );
      });
  }, []);
  async function update(category: "orgInvites" | "commentMentions", enabled: boolean) {
    setSaving(true);
    setError("");
    try { setPreferences(await cloudApi.updateEmailPreferences({ [category]: enabled })); }
    catch (err) { setError((err as Error).message); }
    finally { setSaving(false); }
  }
  return <div className="space-y-6">
    <FormSection title="Email preferences" description="Choose which optional emails to receive. Security and verification emails are always sent.">
      {error && <p role="alert" className="text-nb-danger text-nb-body">{error}</p>}
      {preferences ? <div className="flex flex-col gap-3">
        <Switch label="Organization invitations" checked={preferences.orgInvites} disabled={saving} onCheckedChange={(value) => void update("orgInvites", value)} />
        <Switch label="Comment mentions" checked={preferences.commentMentions} disabled={saving} onCheckedChange={(value) => void update("commentMentions", value)} />
      </div> : !error && <p className="text-nb-caption">Loading email preferences…</p>}
    </FormSection>
    <SettingsPage isEmbedded onClose={() => router.push("/")} />
  </div>;
}
