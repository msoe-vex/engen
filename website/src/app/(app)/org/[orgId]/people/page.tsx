"use client";

import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import Image from "next/image";
import { Camera, Check, Copy, KeyRound, Mail, Shield, Trash2, UserPlus, Users } from "lucide-react";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import { useOrgWorkspace } from "@/components/org/OrgWorkspaceContext";
import {
  Alert,
  Button,
  ContextMenu,
  Dialog,
  DropdownMenu,
  EmptyState,
  ImageField,
  Select,
  TextField,
  type MenuItem,
} from "@/components/ui";
import { cloudApi, type InviteSummary, type MemberSummary } from "@/lib/api/api";
import { getDevToken } from "@/lib/auth/client";
import { useAppSession } from "@/lib/auth/sessionContext";
import { orgRoleLabel } from "@/lib/workspace/roles";
import { showNotification } from "@/components/overlays/Notification";
import type { OrgRole } from "@engineering-notebook/shared";

export default function OrgPeoplePage() {
  const { orgId, org, members, invites, canManage, refresh, setError } = useOrgWorkspace();
  const { data: session } = useAppSession();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removeMember, setRemoveMember] = useState<MemberSummary | null>(null);
  const [revokeInvite, setRevokeInvite] = useState<InviteSummary | null>(null);
  const [selfDemotionPending, setSelfDemotionPending] = useState<{ uid: string; newRole: string } | null>(null);
  const [createdInvite, setCreatedInvite] = useState<InviteSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const [photoMember, setPhotoMember] = useState<MemberSummary | null>(null);
  const [editMember, setEditMember] = useState<MemberSummary | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  function openEditMember(m: MemberSummary) {
    setEditMember(m);
    setEditDisplayName(m.displayName || "");
    setEditTitle(m.title || "");
  }

  const currentUid = session?.user?.id || getDevToken()?.split("|")[0];
  const isOwner = org?.role === "owner";
  const ownerCount = members.filter((m) => m.role === "owner").length;
  const pending = invites.filter(
    (i) => (i.status ?? (i.acceptedAt ? "accepted" : "pending")) === "pending"
  );
  const activeMembers = members.filter((m) => m.status !== "alumni");
  const alumniMembers = members.filter((m) => m.status === "alumni");

  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    queueMicrotask(() => setNowMs(Date.now()));
  }, []);

  function formatInviteExpiration(expiresAt?: string): {
    label: string;
    isExpiringSoon: boolean;
    isExpired: boolean;
  } {
    if (!expiresAt) return { label: "No expiration", isExpiringSoon: false, isExpired: false };
    const diffMs = Date.parse(expiresAt) - (nowMs || Date.parse(expiresAt));
    if (diffMs <= 0) {
      return { label: "Expired", isExpiringSoon: true, isExpired: true };
    }
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffHours / 24);

    if (diffDays >= 1) {
      return {
        label: `Expires in ${diffDays} ${diffDays === 1 ? "day" : "days"}`,
        isExpiringSoon: diffDays <= 1,
        isExpired: false,
      };
    }
    return {
      label: `Expires in ${diffHours} ${diffHours === 1 ? "hour" : "hours"}`,
      isExpiringSoon: true,
      isExpired: false,
    };
  }

  function inviteLink(inv: InviteSummary) {
    if (typeof window === "undefined") return inv.id;
    return `${window.location.origin}/?invite=${inv.id}`;
  }

  async function copyInvite(inv: InviteSummary) {
    try {
      await navigator.clipboard.writeText(inviteLink(inv));
      setCopied(true);
      showNotification("Invite link copied", "success");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard");
    }
  }

  async function copyInviteCode(inv: InviteSummary) {
    try {
      await navigator.clipboard.writeText(inv.id);
      setCopied(true);
      showNotification("Invite code copied", "success");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard");
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        members.map(async (m) => {
          try {
            if (m.imageAssetId) {
              const { url } = await cloudApi.getOrgAssetUrl(orgId, m.imageAssetId);
              next[m.uid] = url;
            } else if (m.useProfileAvatar && m.uid === currentUid) {
              const { url } = await cloudApi.getMyAvatarUrl();
              next[m.uid] = url;
            }
          } catch {
            /* ignore */
          }
        })
      );
      if (!cancelled) setPhotos(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [members, orgId, currentUid]);

  useEffect(() => {
    if (!photoMember) return;
    const latest = members.find((m) => m.uid === photoMember.uid);
    if (latest && latest !== photoMember) {
      queueMicrotask(() => setPhotoMember(latest));
    }
  }, [members, photoMember]);

  function checkAndSetRole(uid: string, targetRole: string) {
    const isSelf = uid === currentUid;
    const currentMember = members.find((m) => m.uid === uid);
    const currentRole = currentMember?.role || "member";
    const roleRank: Record<string, number> = { owner: 3, admin: 2, member: 1 };
    if (isSelf && (roleRank[targetRole] || 0) < (roleRank[currentRole] || 0)) {
      setSelfDemotionPending({ uid, newRole: targetRole });
      return;
    }
    setMemberRole(uid, targetRole);
  }

  async function uploadMemberPhoto(uid: string, file: File) {
    setPhotoBusy(uid);
    try {
      const prev = members.find((m) => m.uid === uid)?.imageAssetId;
      const { asset } = await cloudApi.createOrgAsset(orgId, {
        contentType: file.type || "image/jpeg",
        byteSize: file.size,
      });
      await cloudApi.uploadOrgAssetContent(orgId, asset.id, file, file.type || "image/jpeg");
      await cloudApi.patchMember(orgId, uid, { imageAssetId: asset.id });
      if (prev) {
        await cloudApi.deleteOrgAsset(orgId, prev).catch(() => undefined);
      }
      await refresh();
      showNotification("Photo updated", "success");
    } catch (err) {
      const message = (err as Error).message;
      setError(message);
      showNotification(message, "error");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function clearMemberPhoto(uid: string) {
    setPhotoBusy(uid);
    try {
      const prev = members.find((m) => m.uid === uid)?.imageAssetId;
      await cloudApi.patchMember(orgId, uid, { imageAssetId: null });
      if (prev) {
        await cloudApi.deleteOrgAsset(orgId, prev).catch(() => undefined);
      }
      await refresh();
      showNotification("Photo removed", "success");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPhotoBusy(null);
    }
  }

  function setMemberRole(uid: string, role: string) {
    void cloudApi
      .patchMember(orgId, uid, { role })
      .then(refresh)
      .catch((err) => setError((err as Error).message));
  }

  /** Recreate invite with same email/role. */
  function resendInvite(inv: InviteSummary) {
    void cloudApi
      .deleteInvite(orgId, inv.id)
      .then(() =>
        cloudApi.createInvite(orgId, {
          email: inv.email,
          role: inv.role as OrgRole,
        })
      )
      .then((created) => {
        setCreatedInvite(created);
        refresh();
        showNotification("Invite renewed — share the new link or code", "success");
      })
      .catch((err) => setError((err as Error).message));
  }

  function memberMenuItems(m: MemberSummary): MenuItem[] {
    const isTargetOwner = m.role === "owner";
    const isTargetLastOwner = isTargetOwner && ownerCount <= 1;
    const isSelf = m.uid === currentUid;

    // Self can always edit own org photo/name overrides; non-owners cannot manage owners.
    if ((!canManage && !isSelf) || (!isOwner && isTargetOwner && !isSelf)) {
      return [
        {
          id: "noop",
          label: isTargetOwner ? "Owner (view only)" : "View only",
          disabled: true,
          onSelect: () => undefined,
        },
      ];
    }

    if (isSelf && !canManage) {
      return [
        {
          id: "photo",
          label: "Photo",
          icon: <Camera size={14} />,
          onSelect: () => setPhotoMember(m),
        },
      ];
    }

    const items: MenuItem[] = [
      {
        id: "role-member",
        label: "Set role: Member",
        icon: <Users size={14} />,
        disabled: m.role === "member" || isTargetLastOwner,
        onSelect: () => checkAndSetRole(m.uid, "member"),
      },
      {
        id: "role-admin",
        label: "Set role: Admin",
        icon: <Shield size={14} />,
        disabled: m.role === "admin" || isTargetLastOwner,
        onSelect: () => checkAndSetRole(m.uid, "admin"),
      },
    ];

    if (isOwner) {
      items.push({
        id: "role-owner",
        label: "Set role: Owner",
        icon: <KeyRound size={14} />,
        disabled: m.role === "owner",
        onSelect: () => checkAndSetRole(m.uid, "owner"),
      });
    }

    const isAlumni = m.status === "alumni";
    items.push({
      id: "status",
      label: isAlumni ? "Mark active" : "Mark alumni",
      onSelect: () => {
        void cloudApi
          .patchMember(orgId, m.uid, { status: isAlumni ? "active" : "alumni" })
          .then(refresh)
          .catch((err) => setError((err as Error).message));
      },
    });

    items.push({
      id: "photo",
      label: "Photo",
      icon: <Camera size={14} />,
      onSelect: () => setPhotoMember(m),
    });

    items.push({ id: "sep", separator: true });

    items.push({
      id: "remove",
      label: isTargetLastOwner ? "Cannot remove last owner" : "Remove",
      icon: <Trash2 size={14} />,
      danger: !isTargetLastOwner,
      disabled: isTargetLastOwner,
      onSelect: () => !isTargetLastOwner && setRemoveMember(m),
    });

    return items;
  }

  function inviteMenuItems(inv: InviteSummary): MenuItem[] {
    if (!canManage) {
      return [
        {
          id: "noop",
          label: "View only",
          disabled: true,
          onSelect: () => undefined,
        },
      ];
    }
    return [
      {
        id: "copy-link",
        label: "Copy invite link",
        icon: <Copy size={14} />,
        onSelect: () => void copyInvite(inv),
      },
      {
        id: "copy-code",
        label: "Copy share code",
        icon: <KeyRound size={14} />,
        onSelect: () => void copyInviteCode(inv),
      },
      {
        id: "resend",
        label: "Renew invite",
        icon: <Mail size={14} />,
        onSelect: () => resendInvite(inv),
      },
      { id: "sep", separator: true },
      {
        id: "revoke",
        label: "Revoke",
        icon: <Trash2 size={14} />,
        danger: true,
        onSelect: () => setRevokeInvite(inv),
      },
    ];
  }

  function openCtx(e: ReactMouseEvent, items: MenuItem[]) {
    e.preventDefault();
    setCtx({ x: e.clientX, y: e.clientY, items });
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-nb-title font-semibold text-nb-on-surface">People</h2>
            <p className="text-nb-caption text-nb-on-surface-variant">
              Manage organization members and assign Owner, Admin, or Member roles.
            </p>
          </div>
          {canManage && (
            <Button size="sm" variant="primary" onClick={() => setInviteOpen(true)}>
              <UserPlus size={14} /> Invite
            </Button>
          )}
        </div>

        <h3 className="text-nb-body font-semibold text-nb-on-surface">Active</h3>
        <ul className="divide-y divide-nb-outline-variant/20 rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface">
          {activeMembers.map((m) => {
            const isTargetOwner = m.role === "owner";
            const isTargetLastOwner = isTargetOwner && ownerCount <= 1;
            const photoUrl = photos[m.uid];

            return (
              <li
                key={m.uid}
                className="flex flex-wrap items-center gap-3 px-4 py-3 text-nb-body first:rounded-t-nb-xl last:rounded-b-nb-xl"
                onContextMenu={(e) => openCtx(e, memberMenuItems(m))}
              >
                <div className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-nb-lg bg-nb-surface-low text-nb-on-surface-variant">
                  {photoUrl ? (
                    <Image unoptimized width={64} height={64} src={photoUrl} alt="" className="h-full w-full object-cover" />
                  ) : isTargetOwner ? (
                    <KeyRound size={16} />
                  ) : (
                    <Users size={16} />
                  )}
                  {photoBusy === m.uid && (
                    <span className="absolute inset-0 bg-nb-surface/60 text-[10px] leading-9 text-center">…</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-nb-on-surface">
                    {m.displayName ? (
                      <>
                        <span>{m.displayName}</span>
                        {m.email && (
                          <span className="ml-2 font-normal text-nb-on-surface-variant text-nb-caption">
                            ({m.email})
                          </span>
                        )}
                      </>
                    ) : (
                      m.email || "Member"
                    )}
                    {isTargetLastOwner && (
                      <span className="ml-2 text-nb-caption text-nb-on-surface-variant/70">
                        (Primary owner)
                      </span>
                    )}
                  </div>
                  <div className="text-nb-caption text-nb-on-surface-variant">
                    {m.title ? `${m.title} · ` : ""}
                    {orgRoleLabel(m.role)}
                  </div>
                </div>

                {(m.uid === currentUid || (canManage && (isOwner || !isTargetOwner))) && (
                  <Button size="sm" variant="ghost" onClick={() => openEditMember(m)}>
                    Edit
                  </Button>
                )}

                {canManage && (isOwner || !isTargetOwner) && (
                  <>
                    <button
                      type="button"
                      className={`rounded-nb-lg border px-2 py-1.5 text-nb-caption font-semibold ${
                        m.public === false
                          ? "border-nb-outline-variant/40 text-nb-on-surface-variant"
                          : "border-nb-primary/40 bg-nb-primary/10 text-nb-primary"
                      }`}
                      title="Show on public roster"
                      onClick={() => {
                        void cloudApi
                          .patchMember(orgId, m.uid, { public: m.public === false })
                          .then(refresh)
                          .catch((err) => setError((err as Error).message));
                      }}
                    >
                      {m.public === false ? "Private" : "Public"}
                    </button>
                    <Select
                      containerClassName="w-auto min-w-[7.5rem]"
                      className="px-2 py-1.5 text-nb-label"
                      value={m.role}
                      disabled={isTargetLastOwner}
                      title={isTargetLastOwner ? "Cannot demote the last owner" : undefined}
                      onChange={(e) => checkAndSetRole(m.uid, e.target.value)}
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      {isOwner && <option value="owner">Owner</option>}
                    </Select>
                    <DropdownMenu items={memberMenuItems(m)} />
                  </>
                )}

                {!canManage && m.uid === currentUid && (
                  <DropdownMenu items={memberMenuItems(m)} />
                )}

                {canManage && !isOwner && isTargetOwner && (
                  <span className="rounded-nb-md bg-nb-surface-low px-2 py-1 text-nb-caption font-medium text-nb-on-surface-variant">
                    Owner
                  </span>
                )}
              </li>
            );
          })}
          {!activeMembers.length && (
            <li className="px-4 py-8 text-center text-nb-on-surface-variant">
              No active members.
            </li>
          )}
        </ul>

        {alumniMembers.length > 0 && (
          <>
            <h3 className="mt-4 text-nb-body font-semibold text-nb-on-surface">Alumni</h3>
            <ul className="divide-y divide-nb-outline-variant/20 rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface">
              {alumniMembers.map((m) => {
                const photoUrl = photos[m.uid];
                return (
                <li
                  key={m.uid}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-nb-body"
                  onContextMenu={(e) => openCtx(e, memberMenuItems(m))}
                >
                  <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-nb-lg bg-nb-surface-low text-nb-on-surface-variant">
                    {photoUrl ? (
                      <Image unoptimized width={64} height={64} src={photoUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Users size={16} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-nb-on-surface">
                      {m.displayName || m.email || "Member"}
                      <span className="ml-2 text-nb-caption text-nb-on-surface-variant">Alumni</span>
                    </div>
                    <div className="text-nb-caption text-nb-on-surface-variant">
                      {m.title ? `${m.title} · ` : ""}
                      {orgRoleLabel(m.role)}
                    </div>
                  </div>
                  {(m.uid === currentUid || (canManage && (isOwner || m.role !== "owner"))) && (
                    <Button size="sm" variant="ghost" onClick={() => openEditMember(m)}>
                      Edit
                    </Button>
                  )}
                  {(canManage || m.uid === currentUid) && (
                    <DropdownMenu items={memberMenuItems(m)} />
                  )}
                </li>
              );
              })}
            </ul>
          </>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-nb-title font-semibold text-nb-on-surface">Pending invites & share codes</h2>
        {pending.length > 0 ? (
          <ul className="divide-y divide-nb-outline-variant/20 rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface text-nb-body">
            {pending.map((inv) => {
              const expiry = formatInviteExpiration(inv.expiresAt);
              return (
                <li
                  key={inv.id}
                  className="flex flex-wrap items-center gap-2 px-4 py-3 first:rounded-t-nb-xl last:rounded-b-nb-xl"
                  onContextMenu={(e) => openCtx(e, inviteMenuItems(inv))}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-nb-on-surface">
                      {inv.email || "Open share code"}
                    </div>
                    <div className="text-nb-caption text-nb-on-surface-variant flex flex-wrap items-center gap-1.5">
                      <span>{orgRoleLabel(inv.role)}</span>
                      <span>·</span>
                      <span>{inv.email ? "Restricted to email" : "Anyone with link/code"}</span>
                      <span>·</span>
                      <span
                        className={
                          expiry.isExpired
                            ? "font-semibold text-nb-danger"
                            : expiry.isExpiringSoon
                            ? "font-semibold text-amber-600 dark:text-amber-400"
                            : "text-nb-on-surface-variant"
                        }
                        title={inv.expiresAt ? new Date(inv.expiresAt).toLocaleString() : undefined}
                      >
                        {expiry.label}
                      </span>
                    </div>
                  </div>
                  {canManage && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => void copyInvite(inv)}>
                        {copied ? <Check size={14} /> : <Copy size={14} />} Copy link
                      </Button>
                      <DropdownMenu items={inviteMenuItems(inv)} />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            title="No pending invites"
            description="Create an invite link or share code to invite teammates."
          />
        )}
      </section>

      {createdInvite && (
        <Alert variant="info" className="flex flex-col gap-2">
          <p>
            Invite created ({orgRoleLabel(createdInvite.role)}). Share this link or code with your teammate:
          </p>
          <div className="flex flex-col gap-1">
            <span className="text-nb-caption font-semibold text-nb-on-surface">Invite link:</span>
            <code className="break-all rounded-nb bg-nb-surface-low px-2 py-1 text-nb-caption">
              {inviteLink(createdInvite)}
            </code>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-nb-caption font-semibold text-nb-on-surface">Share code:</span>
            <code className="rounded-nb bg-nb-surface-low px-2 py-1 font-mono text-nb-caption font-bold">
              {createdInvite.id}
            </code>
          </div>
          {createdInvite.email && (
            <p className="text-nb-caption text-nb-on-surface-variant">
              Restricted to: <strong>{createdInvite.email}</strong>
            </p>
          )}
          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="secondary" onClick={() => void copyInvite(createdInvite)}>
              {copied ? <Check size={14} /> : <Copy size={14} />} Copy link
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void copyInviteCode(createdInvite)}>
              Copy code
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCreatedInvite(null)}>
              Dismiss
            </Button>
          </div>
        </Alert>
      )}

      <InvitePeopleDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        isOwner={isOwner}
        onInvite={(email, role, expiresInDays) => {
          setInviteOpen(false);
          void cloudApi
            .createInvite(orgId, { email, role, expiresInDays })
            .then((inv) => {
              setCreatedInvite(inv);
              refresh();
            })
            .catch((err) => setError((err as Error).message));
        }}
      />

      <Dialog
        isOpen={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        title="Edit member"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditMember(null)} disabled={editBusy}>
              Cancel
            </Button>
            <Button
              disabled={editBusy}
              onClick={() => {
                if (!editMember) return;
                setEditBusy(true);
                const payload: { displayName?: string; title?: string | null } = {
                  displayName: editDisplayName.trim(),
                };
                if (canManage && (isOwner || editMember.role !== "owner")) {
                  payload.title = editTitle.trim() || null;
                }
                void cloudApi
                  .patchMember(orgId, editMember.uid, payload)
                  .then(() => {
                    setEditMember(null);
                    refresh();
                  })
                  .catch((err) => setError((err as Error).message))
                  .finally(() => setEditBusy(false));
              }}
            >
              {editBusy ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 py-1">
          <TextField
            label="Display name"
            value={editDisplayName}
            onChange={(e) => setEditDisplayName(e.target.value)}
            placeholder="Member display name"
          />
          {editMember && canManage && (isOwner || editMember.role !== "owner") && (
            <TextField
              label="Title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Credits / public title"
            />
          )}
        </div>
      </Dialog>

      <ConfirmationDialog
        isOpen={Boolean(removeMember)}
        title="Remove person?"
        message={`Remove ${removeMember?.email || removeMember?.uid} from this organization?`}
        confirmLabel="Remove"
        variant="danger"
        onCancel={() => setRemoveMember(null)}
        onConfirm={() => {
          const uid = removeMember?.uid;
          setRemoveMember(null);
          if (!uid) return;
          void cloudApi
            .removeMember(orgId, uid)
            .then(refresh)
            .catch((err) => setError((err as Error).message));
        }}
      />

      <Dialog
        isOpen={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        title="Edit member"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditMember(null)} disabled={editBusy}>
              Cancel
            </Button>
            <Button
              disabled={editBusy}
              onClick={() => {
                if (!editMember) return;
                setEditBusy(true);
                const payload: { displayName?: string; title?: string | null } = {
                  displayName: editDisplayName.trim(),
                };
                if (canManage && (isOwner || editMember.role !== "owner")) {
                  payload.title = editTitle.trim() || null;
                }
                void cloudApi
                  .patchMember(orgId, editMember.uid, payload)
                  .then(() => {
                    setEditMember(null);
                    refresh();
                  })
                  .catch((err) => setError((err as Error).message))
                  .finally(() => setEditBusy(false));
              }}
            >
              {editBusy ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 py-1">
          <TextField
            label="Display name"
            value={editDisplayName}
            onChange={(e) => setEditDisplayName(e.target.value)}
            placeholder="Member display name"
          />
          {editMember && canManage && (isOwner || editMember.role !== "owner") && (
            <TextField
              label="Title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Credits / public title"
            />
          )}
        </div>
      </Dialog>

      <ConfirmationDialog
        isOpen={Boolean(revokeInvite)}
        title="Revoke invite?"
        message={`Revoke invite for ${revokeInvite?.email || "open share code"}? The link and code will no longer work.`}
        confirmLabel="Revoke"
        variant="danger"
        onCancel={() => setRevokeInvite(null)}
        onConfirm={() => {
          const id = revokeInvite?.id;
          setRevokeInvite(null);
          if (!id) return;
          void cloudApi
            .deleteInvite(orgId, id)
            .then(refresh)
            .catch((err) => setError((err as Error).message));
        }}
      />

      <Dialog
        isOpen={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        title="Edit member"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditMember(null)} disabled={editBusy}>
              Cancel
            </Button>
            <Button
              disabled={editBusy}
              onClick={() => {
                if (!editMember) return;
                setEditBusy(true);
                const payload: { displayName?: string; title?: string | null } = {
                  displayName: editDisplayName.trim(),
                };
                if (canManage && (isOwner || editMember.role !== "owner")) {
                  payload.title = editTitle.trim() || null;
                }
                void cloudApi
                  .patchMember(orgId, editMember.uid, payload)
                  .then(() => {
                    setEditMember(null);
                    refresh();
                  })
                  .catch((err) => setError((err as Error).message))
                  .finally(() => setEditBusy(false));
              }}
            >
              {editBusy ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 py-1">
          <TextField
            label="Display name"
            value={editDisplayName}
            onChange={(e) => setEditDisplayName(e.target.value)}
            placeholder="Member display name"
          />
          {editMember && canManage && (isOwner || editMember.role !== "owner") && (
            <TextField
              label="Title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Credits / public title"
            />
          )}
        </div>
      </Dialog>

      <ConfirmationDialog
        isOpen={Boolean(selfDemotionPending)}
        title="Demote yourself?"
        message={`Are you sure you want to demote yourself to ${
          selfDemotionPending ? orgRoleLabel(selfDemotionPending.newRole) : ""
        }? You will lose administrative privileges and won't be able to restore them yourself.`}
        confirmLabel="Demote myself"
        variant="danger"
        onCancel={() => setSelfDemotionPending(null)}
        onConfirm={() => {
          if (selfDemotionPending) {
            setMemberRole(selfDemotionPending.uid, selfDemotionPending.newRole);
            setSelfDemotionPending(null);
          }
        }}
      />

      <Dialog
        isOpen={Boolean(photoMember)}
        onClose={() => !photoBusy && setPhotoMember(null)}
        title="Photo"
        size="sm"
      >
        {photoMember ? (
          <ImageField
            size="lg"
            previewUrl={photos[photoMember.uid] || null}
            busy={photoBusy === photoMember.uid}
            onUpload={(file) => void uploadMemberPhoto(photoMember.uid, file)}
            onRemove={
              photoMember.imageAssetId || photos[photoMember.uid]
                ? () => void clearMemberPhoto(photoMember.uid)
                : undefined
            }
            emptyLabel="Photo"
          />
        ) : null}
      </Dialog>

      <ContextMenu
        open={Boolean(ctx)}
        x={ctx?.x ?? 0}
        y={ctx?.y ?? 0}
        items={ctx?.items ?? []}
        onClose={() => setCtx(null)}
      />
    </div>
  );
}

function InvitePeopleDialog({
  open,
  onClose,
  isOwner,
  onInvite,
}: {
  open: boolean;
  onClose: () => void;
  isOwner?: boolean;
  onInvite: (email?: string, role?: OrgRole, expiresInDays?: number) => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [expiresInDays, setExpiresInDays] = useState(14);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setEmail("");
      setRole("member");
      setExpiresInDays(14);
    });
  }, [open]);

  function submit() {
    onInvite(email.trim() || undefined, role, expiresInDays);
  }

  return (
    <Dialog isOpen={open} onClose={onClose} title="Invite">
      <div className="flex flex-col gap-4">
        <Select
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as OrgRole)}
        >
          <option value="member">Member</option>
          <option value="admin">Admin</option>
          {isOwner && <option value="owner">Owner</option>}
        </Select>

        <Select
          label="Expires"
          value={expiresInDays}
          onChange={(e) => setExpiresInDays(Number(e.target.value))}
        >
          <option value={7}>7 days</option>
          <option value={14}>14 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
        </Select>

        <TextField
          label="Email (optional)"
          type="email"
          placeholder="teammate@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
        />

        <div className="flex justify-end gap-2 pt-2 border-t border-nb-outline-variant/15">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit}>
            Create invite link
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
