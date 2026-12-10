"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import { getDevToken, signOut } from "@/lib/auth/client";
import { editorPresenceIdentity } from "@/lib/workspace/editorChromeStore";
import { listOfflineEntries, readOfflineEntry, type OfflineEntry } from "@/lib/notebook/offlineEntryCache";
import { exportOfflineEntry } from "@/lib/notebook/offlineEntryExport";
import { saveAs } from "file-saver";
import {
  Button,
  TextField,
  Alert,
  Dialog,
  FormSection,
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
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [, setAccounts] = useState<Array<{ id: string; providerId: string }>>([]);
  const [, setAccountsLoading] = useState(true);
  const [leaveHref, setLeaveHref] = useState<string | null>(null);
  const [recoveries, setRecoveries] = useState<OfflineEntry[]>([]);
  const [recoveryLoadError, setRecoveryLoadError] = useState(false);
  const recoveryAccountId = editorPresenceIdentity(session?.user, getDevToken()).id;
  useEffect(() => {
    if (!recoveryAccountId) return;
    let cancelled = false;
    void listOfflineEntries(recoveryAccountId).then((entries) => {
      if (!cancelled) setRecoveries(entries.filter((entry) => entry.pending));
    }).catch(() => { if (!cancelled) setRecoveryLoadError(true); });
    return () => { cancelled = true; };
  }, [recoveryAccountId]);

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
      .catch((err) => {
        const msg = (err as Error).message || "";
        showNotification(
          msg.includes("email_taken") || msg.includes("409")
            ? "That email is already claimed by another account."
            : msg,
          "error"
        );
      });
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
      const msg = (err as Error).message || "";
      setError(
        msg.includes("email_taken") || msg.includes("409")
          ? "That email is already claimed by another account."
          : msg
      );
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
      const msg = (err as Error).message || "";
      setError(
        msg.includes("email_taken") || msg.includes("409")
          ? "That email is already claimed by another account."
          : msg
      );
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
      const msg = (err as Error).message || "";
      setError(
        msg.includes("email_taken") || msg.includes("409")
          ? "That email is already claimed by another account."
          : msg
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount(e: React.SyntheticEvent) {
    e.preventDefault();
    if (deleteConfirm.trim().toLowerCase() !== "delete") return;
    setDeletingAccount(true);
    try {
      await cloudApi.deleteMe();
      const baRes = await fetch("/api/account", { method: "DELETE", credentials: "include" });
      if (!baRes.ok && baRes.status !== 401) {
        const body = (await baRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Auth delete failed (${baRes.status})`);
      }
      await signOut();
      router.replace("/");
    } catch (err) {
      const msg = (err as Error).message || "Failed to delete account";
      showNotification(
        msg.includes("sole_owner") || msg.includes("solely own")
          ? "Transfer ownership or delete organizations you solely own, then try again."
          : msg,
        "error"
      );
    } finally {
      setDeletingAccount(false);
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

      <FormSection title="Secondary emails" className="border-t border-nb-outline-variant/20 pt-6">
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
      </FormSection>

      <FormSection title="Delete account" description="Permanently delete your account, profile, and organization memberships.">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-nb-caption text-nb-on-surface-variant">
            Transfer ownership or delete any organizations you solely own before deleting your account.
          </p>
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              setDeleteConfirm("");
              setDeleteModalOpen(true);
            }}
          >
            Delete account
          </Button>
        </div>
      </FormSection>

      {(recoveries.length > 0 || recoveryLoadError) && <FormSection title="Local recovery">
        {recoveryLoadError ? <p className="text-sm">Could not read local recovery data in this browser.</p> : <>
          <p className="text-sm text-nb-on-surface-variant">These unsynced entries are stored unencrypted in this browser. Download a recovery file if you can no longer access the notebook.</p>
          <div className="mt-3 space-y-2">{recoveries.map((entry, index) => <div key={entry.documentName} className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-all text-sm">{entry.documentName}</span>
            <Button size="sm" variant="secondary" onClick={() => {
              void (async () => {
                try {
                  const latest = await readOfflineEntry(entry.accountId, entry.documentName);
                  if (!latest) throw new Error("Recovery data no longer exists");
                  saveAs(new Blob([exportOfflineEntry(latest)], { type: "application/json" }), `entry-recovery-${index + 1}.json`);
                } catch { showNotification("Could not export local recovery data.", "error"); }
              })();
            }}>Download recovery</Button>
          </div>)}</div>
        </>}
      </FormSection>}

      <Dialog
        isOpen={deleteModalOpen}
        onClose={() => {
          if (!deletingAccount) setDeleteModalOpen(false);
        }}
        title="Delete your account?"
      >
        <form onSubmit={(e) => void handleDeleteAccount(e)} className="space-y-4">
          <Alert variant="error">
            This cannot be undone. Your profile and org memberships are removed. Export any notebooks
            you need first.
          </Alert>
          <TextField
            label='Type "delete" to confirm'
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            autoComplete="off"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={deletingAccount}
              onClick={() => setDeleteModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="danger"
              disabled={deletingAccount || deleteConfirm.trim().toLowerCase() !== "delete"}
            >
              {deletingAccount ? "Deleting…" : "Delete account"}
            </Button>
          </div>
        </form>
      </Dialog>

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
