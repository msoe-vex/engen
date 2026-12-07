"use client";

import { useEffect, useState, type MouseEvent as ReactMouseEvent, Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, BookOpen, Mail, Plus, ArrowRight } from "lucide-react";
import Logo from "@/components/icons/Logo";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import TextPromptDialog from "@/components/dialogs/TextPromptDialog";
import { ShareNotebookDialog } from "@/components/notebook/ShareNotebookDialog";
import {
  Alert,
  Button,
  ContextMenu,
  Dialog,
  DropdownMenu,
  EmptyState,
  ListRow,
  Skeleton,
  type MenuItem,
} from "@/components/ui";
import { assetsBaseUrl, cloudApi, type CloudNotebookSummary, type OrgSummary } from "@/lib/api/api";
import { isOrgAdminRole, orgRoleLabel } from "@/lib/workspace/roles";
import { getDevToken } from "@/lib/auth/client";
import { useAppSession } from "@/lib/auth/sessionContext";
import { GITHUB_ISSUES_URL } from "@/lib/constants";
import { getNotebookActions, getOrgActions } from "@/lib/objectActions";

type RecentNotebook = CloudNotebookSummary & { orgId: string; orgName: string };

function HomeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useAppSession();
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [recent, setRecent] = useState<RecentNotebook[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);
  const [, setBusy] = useState(false);
  const [listReady, setListReady] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitePreview, setInvitePreview] = useState<Awaited<
    ReturnType<typeof cloudApi.getInvite>
  > | null>(null);
  const [shareNb, setShareNb] = useState<RecentNotebook | null>(null);
  const [renameTarget, setRenameTarget] = useState<OrgSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrgSummary | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<OrgSummary | null>(null);
  const [renameNotebook, setRenameNotebook] = useState<RecentNotebook | null>(null);
  const [notebookConfirmation, setNotebookConfirmation] = useState<{ notebook: RecentNotebook; action: "archive" | "delete" } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  function orgMenuItems(org: OrgSummary): MenuItem[] {
    return getOrgActions(org, {
      canManage: isOrgAdminRole(org.role),
      onOpen: () => router.push(`/org/${org.id}`),
      onPeople: () => router.push(`/org/${org.id}/people`),
      onSettings: () => router.push(`/org/${org.id}/settings`),
      onRename: () => setRenameTarget(org),
      onLeave: () => setLeaveTarget(org),
      onDelete: org.role === "owner" ? () => setDeleteTarget(org) : undefined,
    });
  }

  function onOrgContextMenu(e: ReactMouseEvent, org: OrgSummary) {
    e.preventDefault();
    setCtx({ x: e.clientX, y: e.clientY, items: orgMenuItems(org) });
  }

  function notebookMenuItems(nb: RecentNotebook): MenuItem[] {
    const canManage = isOrgAdminRole(orgs.find((org) => org.id === nb.orgId)?.role);
    return getNotebookActions(nb, {
      canManage,
      isArchived: Boolean(nb.archivedAt),
      onOpen: () => router.push(`/org/${nb.orgId}/notebook/${nb.id}`),
      onShare: canManage ? () => setShareNb(nb) : undefined,
      onSettings: () => router.push(`/org/${nb.orgId}/notebook/${nb.id}/setup`),
      onRename: () => setRenameNotebook(nb),
      onExport: () => router.push(`/org/${nb.orgId}/notebook/${nb.id}?action=export`),
      onToggleArchive: () => setNotebookConfirmation({ notebook: nb, action: "archive" }),
      onDelete: () => setNotebookConfirmation({ notebook: nb, action: "delete" }),
    });
  }

  function loadInvitePreview(raw: string) {
    const id = raw.includes("invite=")
      ? (new URL(raw, window.location.origin).searchParams.get("invite") || raw).trim()
      : raw.trim();
    if (!id) return;
    setBusy(true);
    setError(null);
    void cloudApi
      .getInvite(id)
      .then((preview) => {
        setInviteOpen(false);
        setInvitePreview(preview);
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  useEffect(() => {
    const invite = searchParams.get("invite");
    if (invite && authed) {
      queueMicrotask(() => loadInvitePreview(invite));
    }
  }, [searchParams, authed]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const ok = Boolean(session?.user || getDevToken());
      queueMicrotask(() => {
        if (cancelled) return;
        setAuthed(ok);
        if (!ok) return;
        void (async () => {
          try {
            const list = await cloudApi.listOrgs();
            if (cancelled) return;
            setOrgs(list);
            // Cap fan-out; GET dedupe in cloudApi collapses parallel identical calls.
            const notebookLists = await Promise.all(
              list.slice(0, 6).map(async (org) => {
                try {
                  const nbs = await cloudApi.listNotebooks(org.id);
                  return nbs.map((nb) => ({
                    ...nb,
                    orgId: org.id,
                    orgName: org.name,
                  }));
                } catch {
                  return [] as RecentNotebook[];
                }
              })
            );
            const flat = notebookLists
              .flat()
              .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
              .slice(0, 6);
            if (!cancelled) {
              setRecent(flat);
              setError(null);
              setListReady(true);
            }
          } catch (err) {
            if (!cancelled) {
              setError((err as Error).message);
              setListReady(true);
            }
          }
        })();
      });
    };
    load();
    // Refresh on focus / visibility — avoid 8s N+1 polling while idle.
    const onFocus = () => load();
    const onVis = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reloadToken, session?.user]);

  function refresh() {
    setReloadToken((n) => n + 1);
  }

  if (!authed) return null;

  const inviteDefault = searchParams.get("invite") || "";

  return (
    <div className="font-sans">
      <div className="mb-10 flex flex-wrap items-center gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-nb-xl bg-nb-primary shadow-nb-lg shadow-nb-primary/25">
          <Logo className="text-white" size={28} strokeWidth={18} />
        </div>
        <div>
          <h1 className="text-nb-display font-bold tracking-tight text-nb-on-surface">ENGen</h1>
          <p className="text-nb-body text-nb-on-surface-variant">Engineering notebook workspace</p>
        </div>
      </div>

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      <section className="mb-10 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-nb-title font-semibold">Recent notebooks</h2>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setInviteOpen(true)}>
              <Mail size={14} /> Accept invite
            </Button>
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus size={14} /> Create organization
            </Button>
          </div>
        </div>
        {!listReady ? (
          <div className="grid gap-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 rounded-nb-xl border border-nb-outline-variant/20 p-3">
                <Skeleton className="h-10 w-10 shrink-0 rounded-nb-lg" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/5" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
              </div>
            ))}
          </div>
        ) : recent.length > 0 ? (
          <div className="grid gap-2">
            {recent.map((nb) => (
              <ListRow key={`${nb.orgId}-${nb.id}`} interactive onContextMenu={(event) => {
                event.preventDefault();
                setCtx({ x: event.clientX, y: event.clientY, items: notebookMenuItems(nb) });
              }}>
                <Link
                  href={`/org/${nb.orgId}/notebook/${nb.id}`}
                  className="flex min-w-0 flex-1 items-center gap-4"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-nb-lg bg-nb-tertiary/10 text-nb-tertiary">
                    <BookOpen size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-semibold text-nb-on-surface">
                      {nb.title || nb.name}
                    </div>
                    <div className="text-nb-caption text-nb-on-surface-variant">{nb.orgName}</div>
                  </div>
                  <ArrowRight size={16} className="text-nb-on-surface-variant opacity-50" />
                </Link>
                <DropdownMenu items={notebookMenuItems(nb)} />
              </ListRow>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No notebooks yet"
            description="Create an organization, then add a notebook."
          />
        )}
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-nb-title font-semibold">Organizations</h2>
        <div className="grid gap-2">
          {orgs.map((org) => (
            <ListRow
              key={org.id}
              interactive
              onContextMenu={(e) => onOrgContextMenu(e, org)}
            >
              <Link
                href={`/org/${org.id}`}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-4"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-nb-lg bg-nb-primary/10 text-nb-primary">
                  <Building2 size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-semibold text-nb-on-surface">{org.name}</h3>
                  <p className="text-nb-caption text-nb-on-surface-variant">
                    {org.role ? orgRoleLabel(org.role) : "Member"}
                  </p>
                </div>
              </Link>
              <DropdownMenu items={orgMenuItems(org)} />
            </ListRow>
          ))}
          {!orgs.length && (
            <EmptyState
              title="No organizations yet"
              description="Create one or accept an invite to get started."
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  Create organization
                </Button>
              }
            />
          )}
        </div>
      </section>

      <TextPromptDialog
        isOpen={createOpen}
        title="Create organization"
        label="Organization name"
        initialValue="My Organization"
        confirmLabel="Create"
        onCancel={() => setCreateOpen(false)}
        onConfirm={(name) => {
          setCreateOpen(false);
          setBusy(true);
          void cloudApi
            .createOrg(name)
            .then(refresh)
            .catch((err) => setError((err as Error).message))
            .finally(() => setBusy(false));
        }}
      />

      <TextPromptDialog
        isOpen={inviteOpen}
        title="Accept invite"
        label="Paste invite link or enter share code"
        placeholder="e.g. 5fa5ba86-96fd... or https://.../?invite=..."
        initialValue={inviteDefault}
        confirmLabel="Continue"
        onCancel={() => setInviteOpen(false)}
        onConfirm={(raw) => {
          loadInvitePreview(raw);
        }}
      />

      <Dialog
        isOpen={Boolean(invitePreview)}
        onClose={() => setInvitePreview(null)}
        title="Join organization"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setInvitePreview(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!invitePreview) return;
                const id = invitePreview.id;
                setInvitePreview(null);
                setBusy(true);
                void cloudApi
                  .acceptInvite(id)
                  .then((res) => {
                    refresh();
                    if (res.orgId) router.push(`/org/${res.orgId}`);
                  })
                  .catch((err) => setError((err as Error).message))
                  .finally(() => setBusy(false));
              }}
            >
              Join organization
            </Button>
          </div>
        }
      >
        {invitePreview && (
          <div className="flex items-center gap-4 py-2">
            {invitePreview.orgLogoAssetId ? (
              <Image unoptimized width={64} height={64}
                src={`${assetsBaseUrl()}/public/assets/${invitePreview.orgLogoAssetId}`}
                alt={invitePreview.orgName}
                className="h-12 w-12 rounded-xl object-cover border border-nb-outline-variant shrink-0"
              />
            ) : (
              <div className="h-12 w-12 rounded-xl bg-nb-surface-low border border-nb-outline-variant flex items-center justify-center text-nb-on-surface-variant shrink-0">
                <Building2 size={22} />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-base font-bold text-nb-on-surface truncate">
                {invitePreview.orgName}
              </div>
              <div className="text-xs text-nb-on-surface-variant mt-0.5">
                You&apos;ve been invited to join as{" "}
                <span className="font-semibold text-nb-on-surface">
                  {orgRoleLabel(invitePreview.role)}
                </span>
                .
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <TextPromptDialog
        isOpen={Boolean(renameTarget)}
        title="Rename organization"
        label="Organization name"
        initialValue={renameTarget?.name || ""}
        confirmLabel="Save"
        onCancel={() => setRenameTarget(null)}
        onConfirm={(name) => {
          const id = renameTarget?.id;
          setRenameTarget(null);
          if (!id) return;
          void cloudApi
            .patchOrg(id, { name })
            .then(refresh)
            .catch((err) => setError((err as Error).message));
        }}
      />

      <ShareNotebookDialog
        open={Boolean(shareNb)}
        onClose={() => setShareNb(null)}
        orgId={shareNb?.orgId}
        notebookId={shareNb?.id}
        notebookName={shareNb?.title || shareNb?.name}
        initialAccess={shareNb?.access}
        onSaved={() => refresh()}
      />

      <TextPromptDialog isOpen={Boolean(renameNotebook)} title="Rename notebook" label="Notebook name" initialValue={renameNotebook?.name || ""} confirmLabel="Save" onCancel={() => setRenameNotebook(null)} onConfirm={(name) => {
        const notebook = renameNotebook;
        setRenameNotebook(null);
        if (notebook) void cloudApi.patchNotebook(notebook.orgId, notebook.id, { name, title: name }).then(refresh).catch((err) => setError((err as Error).message));
      }} />
      <ConfirmationDialog isOpen={Boolean(notebookConfirmation)} title={notebookConfirmation?.action === "delete" ? "Delete notebook?" : notebookConfirmation?.notebook.archivedAt ? "Unarchive notebook?" : "Archive notebook?"} message={notebookConfirmation?.action === "delete" ? "This permanently deletes the notebook and its contents." : notebookConfirmation?.notebook.archivedAt ? "Restore write access to this notebook?" : "Make this notebook read-only until it is unarchived?"} confirmLabel={notebookConfirmation?.action === "delete" ? "Delete notebook" : notebookConfirmation?.notebook.archivedAt ? "Unarchive" : "Archive"} confirmText={notebookConfirmation?.action === "delete" || !notebookConfirmation?.notebook.archivedAt ? notebookConfirmation?.notebook.name : undefined} variant={notebookConfirmation?.action === "delete" ? "danger" : "warning"} onCancel={() => setNotebookConfirmation(null)} onConfirm={() => {
        const target = notebookConfirmation;
        setNotebookConfirmation(null);
        if (!target) return;
        const { notebook, action } = target;
        const request = action === "delete" ? cloudApi.deleteNotebook(notebook.orgId, notebook.id) : notebook.archivedAt ? cloudApi.unarchiveNotebook(notebook.orgId, notebook.id) : cloudApi.archiveNotebook(notebook.orgId, notebook.id);
        void request.then(refresh).catch((err) => setError((err as Error).message));
      }} />

      <ConfirmationDialog
        isOpen={Boolean(leaveTarget)}
        title="Leave organization?"
        message={`You will lose access to ${leaveTarget?.name || "this organization"} and its notebooks.`}
        confirmLabel="Leave organization"
        variant="danger"
        onCancel={() => setLeaveTarget(null)}
        onConfirm={() => {
          const uid = session?.user?.id || getDevToken()?.split("|")[0];
          const id = leaveTarget?.id;
          setLeaveTarget(null);
          if (id && uid) void cloudApi.removeMember(id, uid).then(refresh).catch((err) => setError((err as Error).message));
        }}
      />
      <ConfirmationDialog
        isOpen={Boolean(deleteTarget)}
        title="Delete organization?"
        message={`Delete “${deleteTarget?.name}” and all of its notebooks? This cannot be undone.`}
        confirmLabel="Delete organization"
        confirmText={deleteTarget?.name}
        variant="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const id = deleteTarget?.id;
          setDeleteTarget(null);
          if (!id) return;
          void cloudApi
            .deleteOrg(id)
            .then(refresh)
            .catch((err) => setError((err as Error).message));
        }}
      />

      <ContextMenu
        open={Boolean(ctx)}
        x={ctx?.x ?? 0}
        y={ctx?.y ?? 0}
        items={ctx?.items ?? []}
        onClose={() => setCtx(null)}
      />

      <footer className="mt-16 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-nb-outline-variant/20 pt-8 pb-8 text-[11px] font-semibold text-nb-on-surface-variant">
        <Link href="/about" className="hover:text-nb-primary transition-colors">
          About
        </Link>
        <Link href="/help" className="hover:text-nb-primary transition-colors">
          Help &amp; Docs
        </Link>
        <Link href="/privacy" className="hover:text-nb-primary transition-colors">
          Privacy
        </Link>
        <Link href="/terms" className="hover:text-nb-primary transition-colors">
          Terms
        </Link>
        <a
          href={GITHUB_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-nb-primary transition-colors"
        >
          Report Issue
        </a>
      </footer>
    </div>
  );
}

export default function CloudHomePage() {
  return (
    <Suspense fallback={null}>
      <HomeInner />
    </Suspense>
  );
}
