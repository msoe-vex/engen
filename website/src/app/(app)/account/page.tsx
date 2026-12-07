"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import {
  Button,
  TextField,
  Alert,
} from "@/components/ui";
import { cloudApi } from "@/lib/api/api";
import { authClient } from "@/lib/auth/client";
import { useAppSession } from "@/lib/auth/sessionContext";
import { showNotification } from "@/components/overlays/Notification";
import { takeSecondaryEmailToken } from "@/lib/auth/secondaryEmailVerification";

type Secondary = { email: string; verified: boolean; verifiedAt?: string; addedAt?: string };

export default function AccountProfilePage() {
  const router = useRouter();
  const { data: session } = useAppSession();
  const lastVerificationToken = useRef<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [initialDisplayName, setInitialDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [secondaries, setSecondaries] = useState<Secondary[]>([]);
  const [newEmail, setNewEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [, setAccounts] = useState<Array<{ id: string; providerId: string }>>([]);
  const [, setAccountsLoading] = useState(true);
  const [leaveHref, setLeaveHref] = useState<string | null>(null);

  const refreshProfile = useCallback(() => {
    return cloudApi
      .me()
      .then(async (u) => {
        const row = u as {
          displayName?: string;
          email?: string;
          imageAssetId?: string;
          secondaryEmails?: Secondary[];
        };
        const name = row.displayName || session?.user?.name || "";
        setDisplayName(name);
        setInitialDisplayName(name);
        setEmail(row.email || session?.user?.email || "");
        setSecondaries(row.secondaryEmails || []);
        if (row.imageAssetId) {
          try {
            const { url } = await cloudApi.getMyAvatarUrl();
            setAvatarUrl(url);
          } catch {
            setAvatarUrl(null);
          }
        } else {
          setAvatarUrl(null);
        }
      })
      .catch(() => {
        const name = session?.user?.name || "";
        setDisplayName(name);
        setInitialDisplayName(name);
        setEmail(session?.user?.email || "");
        setAvatarUrl(null);
      });
  }, [session?.user?.name, session?.user?.email]);

  useEffect(() => {
    let cancelled = false;
    void refreshProfile();

    if (session?.user) {
      void authClient
        .listAccounts()
        .then((res) => {
          if (!cancelled && res.data) {
            setAccounts(res.data as Array<{ id: string; providerId: string }>);
          }
        })
        .catch(() => null)
        .finally(() => {
          if (!cancelled) setAccountsLoading(false);
        });
    } else {
      queueMicrotask(() => {
        if (!cancelled) setAccountsLoading(false);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [session?.user, refreshProfile]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const token = takeSecondaryEmailToken(url);
    if (!token || lastVerificationToken.current === token) return;
    lastVerificationToken.current = token;
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    void cloudApi
      .verifySecondaryEmail(token)
      .then(() => {
        showNotification("Secondary email verified", "success");
        return refreshProfile();
      })
      .catch((err) => showNotification((err as Error).message, "error"));
  }, [refreshProfile]);

  const isDirty = displayName.trim() !== initialDisplayName.trim();

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    const handleClickCapture = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest("a");
      if (!target) return;
      const href = target.getAttribute("href");
      if (!href || href.startsWith("#") || target.target === "_blank") return;

      if (href !== window.location.pathname) {
        e.preventDefault();
        e.stopPropagation();
        setLeaveHref(href);
      }
    };
    document.addEventListener("click", handleClickCapture, true);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleClickCapture, true);
    };
  }, [isDirty]);

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const name = displayName.trim() || undefined;
      await cloudApi.patchMe({ displayName: name });
      setInitialDisplayName(name || "");
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("ene:profile-updated", { detail: { displayName: name } })
        );
      }
      setMessage("Profile saved.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function addEmail() {
    if (!newEmail.trim()) return;
    setSaving(true);
    try {
      const targetEmail = newEmail.trim();
      const res = await cloudApi.addSecondaryEmail(targetEmail);
      setSecondaries(res.secondaryEmails);
      setNewEmail("");
      showNotification(`Verification email sent to ${targetEmail}. Check your inbox.`, "success");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removeEmail(addr: string) {
    setSaving(true);
    try {
      const res = await cloudApi.removeSecondaryEmail(addr);
      setSecondaries(res.secondaryEmails);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="w-full max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-nb-title font-semibold text-nb-on-surface">Profile</h2>
          <p className="mt-1 text-nb-body text-nb-on-surface-variant">
            Manage your display name across organizations and notebooks.
          </p>
        </div>
        {isDirty && (
          <span className="rounded-full bg-amber-500/10 border border-amber-500/30 px-3 py-1 text-nb-caption font-semibold text-amber-700 dark:text-amber-400">
            Unsaved changes
          </span>
        )}
      </div>

      {session?.user && !session.user.emailVerified && (
        <Alert variant="warning" className="flex items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-xs">Email not verified</p>
            <p className="text-xs text-nb-on-surface-variant">
              Please verify your email address to ensure full account recovery and access.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              showNotification("Verification email dispatched", "success");
            }}
          >
            Send verification
          </Button>
        </Alert>
      )}

      <section className="space-y-3">
        <TextField
          label="Display name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && !saving && isDirty) {
              event.preventDefault();
              void save();
            }
          }}
          placeholder="Your name"
        />
        <p className="text-nb-caption text-nb-on-surface-variant">
          Default name for new org memberships. Existing org People names stay independent.
        </p>
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 overflow-hidden rounded-full bg-nb-surface-variant/40">
            {avatarUrl ? (
              <Image unoptimized width={64} height={64} src={avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="account-avatar-upload"
              type="file"
              accept="image/*"
              className="hidden"
              disabled={avatarBusy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setAvatarBusy(true);
                void cloudApi
                  .uploadMyAvatar(file, file.type || "image/jpeg")
                  .then(() => refreshProfile())
                  .then(() => showNotification("Default photo updated", "success"))
                  .catch((err) => setError((err as Error).message))
                  .finally(() => setAvatarBusy(false));
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={avatarBusy}
              onClick={() => document.getElementById("account-avatar-upload")?.click()}
            >
              {avatarBusy ? "Uploading…" : "Upload default photo"}
            </Button>
            {avatarUrl && (
              <Button
                size="sm"
                variant="ghost"
                disabled={avatarBusy}
                onClick={() => {
                  setAvatarBusy(true);
                  void cloudApi
                    .deleteMyAvatar()
                    .then(() => refreshProfile())
                    .then(() => showNotification("Default photo removed", "success"))
                    .catch((err) => setError((err as Error).message))
                    .finally(() => setAvatarBusy(false));
                }}
              >
                Remove
              </Button>
            )}
          </div>
        </div>
        <div className="space-y-1">
          <TextField
            label="Primary email"
            value={email}
            disabled
            readOnly
          />
          <p className="text-nb-caption text-nb-on-surface-variant">
            Primary email is your main sign-in email. To change it, add and verify a secondary email below, then set it as primary.
          </p>
        </div>
      </section>
      {error && <p className="text-nb-caption text-nb-danger">{error}</p>}
      {message && <p className="text-nb-caption text-nb-primary">{message}</p>}
      <Button variant="primary" disabled={saving || !isDirty} onClick={() => void save()}>
        {saving ? "Saving…" : "Save profile"}
      </Button>

      <section className="space-y-3 border-t border-nb-outline-variant/20 pt-6">
        <h3 className="text-nb-body font-semibold text-nb-on-surface">Secondary emails</h3>
        <ul className="divide-y divide-nb-outline-variant/20 rounded-nb-xl border border-nb-outline-variant/30">
          {secondaries.map((s) => (
            <li key={s.email} className="flex items-center justify-between gap-3 px-4 py-3 text-nb-body">
              <div>
                <span className="font-medium">{s.email}</span>
                <span className="ml-2 text-nb-caption text-nb-on-surface-variant">
                  {s.verified ? "Verified" : "Pending verification"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {!s.verified && <Button size="sm" variant="secondary" disabled={saving} onClick={async () => {
                  setSaving(true);
                  try { await cloudApi.resendSecondaryEmail(s.email); showNotification(`Verification email sent to ${s.email}.`, "success"); }
                  catch (err) { showNotification((err as Error).message, "error"); }
                  finally { setSaving(false); }
                }}>Send new link</Button>}
                {s.verified && s.email !== email && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await authClient.changeEmail({
                          newEmail: s.email,
                          callbackURL: window.location.origin + "/account",
                        });
                        setEmail(s.email);
                        showNotification(`Primary email updated to ${s.email}`, "success");
                        await refreshProfile();
                      } catch (err) {
                        showNotification((err as Error).message || "Failed to set primary email", "error");
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    Make primary
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => void removeEmail(s.email)}>
                  Remove
                </Button>
              </div>
            </li>
          ))}
          {!secondaries.length && (
            <li className="px-4 py-6 text-center text-nb-caption text-nb-on-surface-variant">
              No secondary emails yet.
            </li>
          )}
        </ul>
        <div className="flex flex-wrap gap-2">
          <TextField
            label="Add email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && !saving && newEmail.trim()) {
                event.preventDefault();
                void addEmail();
              }
            }}
            placeholder="you@school.edu"
          />
          <Button size="sm" variant="secondary" disabled={saving || !newEmail.trim()} onClick={() => void addEmail()}>
            Add & send verify
          </Button>
        </div>
      </section>

      <ConfirmationDialog
        isOpen={Boolean(leaveHref)}
        title="Leave without saving?"
        message="You have unsaved changes. Leave this page anyway?"
        variant="warning"
        confirmLabel="Leave"
        onConfirm={() => {
          const href = leaveHref;
          setLeaveHref(null);
          if (href) router.push(href);
        }}
        onCancel={() => setLeaveHref(null)}
      />
    </div>
  );
}
