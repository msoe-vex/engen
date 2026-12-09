"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Shield,
  Users,
  Building2,
  Activity,
  Server,
  Sparkles,
  Search,
  RefreshCw,
  ExternalLink,
  ArrowUpRight,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
  TabNav,
} from "@/components/ui";
import { showNotification } from "@/components/overlays/Notification";
import { cloudApi, collabWsUrl } from "@/lib/api/api";
import { platformRoleLabel } from "@/lib/workspace/roles";
import { getDevToken } from "@/lib/auth/client";
import { useAppSession } from "@/lib/auth/sessionContext";

type AdminTab = "summary" | "users" | "orgs" | "metrics" | "logs";

export default function AdminPage() {
  const { data: session } = useAppSession();
  const currentUid = session?.user?.id || getDevToken()?.split("|")[0];
  const [tab, setTab] = useState<AdminTab>("summary");
  const [collabStatus, setCollabStatus] = useState<"checking" | "online" | "offline">("checking");
  const [users, setUsers] = useState<
    Array<{
      uid: string;
      email?: string;
      displayName?: string;
      platformRole?: string;
      grants?: { platformAi?: boolean };
      createdAt?: string;
      updatedAt?: string;
    }>
  >([]);
  const [orgs, setOrgs] = useState<
    Array<{
      id: string;
      name: string;
      slug?: string;
      createdAt?: string;
      createdBy?: string;
      membersCount?: number;
      notebooksCount?: number;
      publicPage?: { visibility?: string };
    }>
  >([]);
  const [metrics, setMetrics] = useState<Awaited<ReturnType<typeof cloudApi.adminMetrics>> | null>(null);
  const [logs, setLogs] = useState<
    Array<{
      timestamp: string;
      severity: string;
      service: string;
      message: string;
      requestId?: string;
      details?: Record<string, unknown>;
    }>
  >([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logService, setLogService] = useState("all");
  const [logSeverity, setLogSeverity] = useState("ALL");
  const [logSearch, setLogSearch] = useState("");
  const [logRange, setLogRange] = useState<"1h" | "24h" | "7d" | "custom">("24h");
  const [logSince, setLogSince] = useState("");
  const [logUntil, setLogUntil] = useState("");
  const [logLimit, setLogLimit] = useState(50);
  const [logPageStack, setLogPageStack] = useState<string[]>([]);
  const [logNextToken, setLogNextToken] = useState<string | undefined>(undefined);
  const [expandedLogIdx, setExpandedLogIdx] = useState<number | null>(null);
  const [logWindowStart, setLogWindowStart] = useState<string>(() =>
    new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterRole, setFilterRole] = useState<"all" | "admin" | "ai">("all");
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<{ uid: string; email?: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const httpUrl = collabWsUrl()
      .replace(/^wss:\/\//, "https://")
      .replace(/^ws:\/\//, "http://")
      .replace(/\/$/, "");
    fetch(`${httpUrl}/health`, { method: "GET", mode: "no-cors" })
      .then(() => {
        if (!cancelled) setCollabStatus("online");
      })
      .catch(() => {
        if (!cancelled) setCollabStatus("offline");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    if (tab !== "logs") return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setLogsLoading(true);
    });
    const currentToken = logPageStack[logPageStack.length - 1];
    const sinceIso = logRange === "custom" ? (logSince ? new Date(logSince).toISOString() : undefined) : logWindowStart;
    const untilIso = logRange === "custom" && logUntil ? new Date(logUntil).toISOString() : undefined;

    void cloudApi
      .adminLogs({
        service: logService,
        severity: logSeverity,
        search: logSearch || undefined,
        since: sinceIso,
        until: untilIso,
        limit: logLimit,
        pageToken: currentToken,
      })
      .then((res) => {
        if (!cancelled) {
          setLogs(res.entries || []);
          setLogNextToken(res.nextPageToken);
        }
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLogsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, logService, logSeverity, logSearch, logRange, logSince, logUntil, logWindowStart, logLimit, logPageStack, reloadToken]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [u, o, m] = await Promise.all([
          cloudApi.adminUsers().catch(() => []),
          cloudApi.adminOrgs().catch(() => []),
          cloudApi.adminMetrics().catch(() => null),
        ]);
        if (cancelled) return;
        setUsers(u);
        setOrgs(o);
        setMetrics(m);
        setError(null);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  function refresh() {
    setReloadToken((n) => n + 1);
  }

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const matchSearch =
        !q ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.displayName && u.displayName.toLowerCase().includes(q)) ||
        u.uid.toLowerCase().includes(q);
      if (!matchSearch) return false;
      if (filterRole === "admin") return u.platformRole === "service_admin";
      if (filterRole === "ai") return Boolean(u.grants?.platformAi);
      return true;
    });
  }, [users, search, filterRole]);

  const filteredOrgs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        (o.slug && o.slug.toLowerCase().includes(q)) ||
        o.id.toLowerCase().includes(q)
    );
  }, [orgs, search]);

  const togglePlatformAi = async (uid: string, current: boolean) => {
    setBusyUid(uid);
    try {
      await cloudApi.patchAdminUser(uid, {
        grants: { platformAi: !current },
      });
      showNotification(`Platform AI ${!current ? "granted" : "revoked"}`, "success");
      refresh();
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setBusyUid(null);
    }
  };

  const toggleServiceAdmin = async (uid: string, currentRole?: string) => {
    setBusyUid(uid);
    const nextRole = currentRole === "service_admin" ? null : "service_admin";
    try {
      await cloudApi.patchAdminUser(uid, {
        platformRole: nextRole,
      });
      // Reflect role change immediately without a full-page reload
      setUsers((prev) =>
        prev.map((u) => {
          if (u.uid !== uid) return u;
          if (nextRole) return { ...u, platformRole: nextRole };
          const rest = { ...u };
          delete rest.platformRole;
          return rest;
        })
      );
      showNotification(
        nextRole ? "Granted Service Admin role" : "Removed Service Admin role",
        "success"
      );
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setBusyUid(null);
    }
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;
    const { uid } = userToDelete;
    setUserToDelete(null);
    setBusyUid(uid);
    try {
      // 1. Delete user from Core platform store (organizations, profile)
      await cloudApi.deleteAdminUser(uid);

      // 2. Cascade delete from Better Auth (users, accounts, sessions)
      try {
        await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
          method: "DELETE",
        });
      } catch (authErr) {
        console.warn("Failed to cascade delete Better Auth user records:", authErr);
      }

      showNotification("User removed from platform", "success");
      refresh();
    } catch (err) {
      showNotification((err as Error).message, "error");
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl font-sans pb-16">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          backHref="/"
          backLabel="Home"
          title={
            <span className="inline-flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-nb-primary/10 text-nb-primary shadow-xs ring-1 ring-nb-primary/20">
                <Shield size={20} />
              </span>
              Platform Administration
            </span>
          }
          description="Global management for users, organization workspaces, cluster services, and operational health."
        />
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={refresh}
            disabled={refreshing}
            className="h-9 gap-1.5"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin text-nb-primary" : ""} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      </div>

      {error && (
        <div className="mt-4">
          <Alert variant="error">{error}</Alert>
        </div>
      )}

      {/* Main Tabs Navigation */}
      <div className="mt-6">
        <TabNav
          activeId={tab}
          onSelect={(id) => {
            setTab(id as AdminTab);
            setSearch("");
          }}
          items={[
            { id: "summary", label: "Summary" },
            { id: "users", label: "Users", count: users.length },
            { id: "orgs", label: "Organizations", count: orgs.length },
            { id: "metrics", label: "Traffic & Latency" },
            { id: "logs", label: "Logs" },
          ]}
        />
      </div>

      {loading ? (
        <div className="flex min-h-[300px] items-center justify-center">
          <Spinner size={32} />
        </div>
      ) : (
        <div className="mt-6">
          {/* TAB 0: SUMMARY */}
          {tab === "summary" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Card className="flex items-center gap-3.5 p-4 border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <Users size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                    Registered Users
                  </p>
                  <p className="text-2xl font-black text-nb-on-surface">{users.length}</p>
                </div>
              </Card>

              <Card className="flex items-center gap-3.5 p-4 border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Building2 size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                    Organizations
                  </p>
                  <p className="text-2xl font-black text-nb-on-surface">{orgs.length}</p>
                </div>
              </Card>

              <Card className="flex items-center gap-3.5 p-4 border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <Activity size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                    Total Requests
                  </p>
                  <p className="text-2xl font-black text-nb-on-surface">
                    {metrics?.totalRequests ?? "0"}
                  </p>
                </div>
              </Card>

              <Card className="flex items-center gap-3.5 p-4 border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Server size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                    Core Service
                  </p>
                  <p className="text-lg font-bold text-nb-on-surface flex items-center gap-1.5 mt-0.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    Online
                  </p>
                </div>
              </Card>

              <Card className="flex items-center gap-3.5 p-4 border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  <Server size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                    Collab Service
                  </p>
                  <p className="text-lg font-bold text-nb-on-surface flex items-center gap-1.5 mt-0.5">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        collabStatus === "online"
                          ? "bg-emerald-500"
                          : collabStatus === "offline"
                            ? "bg-red-500"
                            : "bg-amber-400"
                      }`}
                    />
                    {collabStatus === "online" ? "Online" : collabStatus === "offline" ? "Offline" : "Checking…"}
                  </p>
                </div>
              </Card>
            </div>
          )}

          {/* TAB 1: USERS */}
          {tab === "users" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-nb-on-surface-variant"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by email, name, or UID…"
                    className="h-10 w-full rounded-xl border border-nb-outline-variant/30 bg-nb-surface pl-9 pr-4 text-sm text-nb-on-surface placeholder:text-nb-on-surface-variant/60 focus:border-nb-primary focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-nb-on-surface-variant flex items-center gap-1">
                    <SlidersHorizontal size={13} /> Filter:
                  </span>
                  <select
                    value={filterRole}
                    onChange={(e) => setFilterRole(e.target.value as "all" | "admin" | "ai")}
                    className="h-9 rounded-lg border border-nb-outline-variant/30 bg-nb-surface px-2.5 text-xs font-medium text-nb-on-surface focus:border-nb-primary focus:outline-none"
                  >
                    <option value="all">All Users</option>
                    <option value="admin">Service Admins</option>
                    <option value="ai">Platform AI Granted</option>
                  </select>
                </div>
              </div>

              {filteredUsers.length > 0 ? (
                <div className="overflow-hidden rounded-2xl border border-nb-outline-variant/30 bg-nb-surface shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-nb-outline-variant/20 bg-nb-surface-low text-[11px] font-bold uppercase tracking-wider text-nb-on-surface-variant">
                        <tr>
                          <th className="px-5 py-3">User</th>
                          <th className="px-4 py-3">Primary Email</th>
                          <th className="px-4 py-3">Platform Role</th>
                          <th className="px-4 py-3">Capabilities</th>
                          <th className="px-5 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nb-outline-variant/20">
                        {filteredUsers.map((u) => {
                          const isAdmin = u.platformRole === "service_admin";
                          const hasAi = Boolean(u.grants?.platformAi);
                          const isBusy = busyUid === u.uid;

                          return (
                            <tr key={u.uid} className="hover:bg-nb-surface-low/50 transition-colors">
                              <td className="px-5 py-3.5">
                                <div className="font-semibold text-nb-on-surface">
                                  {u.displayName || "Unnamed User"}
                                </div>
                                <div className="font-mono text-xs text-nb-on-surface-variant/70">
                                  {u.uid}
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                {u.email ? (
                                  <span className="font-medium text-nb-on-surface">{u.email}</span>
                                ) : (
                                  <span className="text-nb-on-surface-variant/50 italic text-xs">No email</span>
                                )}
                              </td>
                              <td className="px-4 py-3.5">
                                <Badge
                                  tone={isAdmin ? "primary" : "neutral"}
                                  className="font-medium"
                                >
                                  {platformRoleLabel(u.platformRole)}
                                </Badge>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex items-center gap-1.5">
                                  <Badge
                                    tone={hasAi ? "tertiary" : "neutral"}
                                    className="gap-1 font-medium"
                                  >
                                    <Sparkles size={11} />
                                    {hasAi ? "Platform AI" : "Standard"}
                                  </Badge>
                                </div>
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <Button
                                    size="sm"
                                    variant={hasAi ? "ghost" : "secondary"}
                                    disabled={isBusy}
                                    onClick={() => void togglePlatformAi(u.uid, hasAi)}
                                    className="h-8 text-xs font-semibold"
                                  >
                                    {hasAi ? "Revoke AI" : "Grant AI"}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant={isAdmin ? "secondary" : "ghost"}
                                    disabled={isBusy || (isAdmin && u.uid === currentUid)}
                                    title={isAdmin && u.uid === currentUid ? "You cannot demote yourself" : undefined}
                                    onClick={() => void toggleServiceAdmin(u.uid, u.platformRole)}
                                    className="h-8 text-xs font-semibold"
                                  >
                                    {isAdmin ? "Demote" : "Promote Admin"}
                                  </Button>
                                  {u.uid !== currentUid && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={isBusy}
                                      onClick={() => setUserToDelete({ uid: u.uid, email: u.email })}
                                      className="h-8 w-8 p-0 text-nb-danger hover:bg-nb-danger/10"
                                      title="Delete user"
                                    >
                                      <Trash2 size={14} />
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No users found"
                  description={
                    search ? `No users matching “${search}”` : "No users bootstrapped in Firestore."
                  }
                />
              )}
            </div>
          )}

          {/* TAB 2: ORGANIZATIONS */}
          {tab === "orgs" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="relative flex-1 max-w-md">
                  <Search
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-nb-on-surface-variant"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by organization name or slug…"
                    className="h-10 w-full rounded-xl border border-nb-outline-variant/30 bg-nb-surface pl-9 pr-4 text-sm text-nb-on-surface placeholder:text-nb-on-surface-variant/60 focus:border-nb-primary focus:outline-none"
                  />
                </div>
              </div>

              {filteredOrgs.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredOrgs.map((org) => {
                    const isPublished = org.publicPage?.visibility === "public";
                    return (
                      <Card
                        key={org.id}
                        className="flex flex-col justify-between p-4 border border-nb-outline-variant/30 bg-nb-surface hover:border-nb-outline-variant/60 transition-colors"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-bold text-base text-nb-on-surface">{org.name}</h3>
                            <Badge tone={isPublished ? "tertiary" : "neutral"}>
                              {isPublished ? "Public Site" : "Private Workspace"}
                            </Badge>
                          </div>
                          <p className="mt-1 font-mono text-xs text-nb-on-surface-variant">
                            slug: {org.slug || "—"}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-nb-on-surface-variant/70 break-all md:truncate">
                            id: {org.id}
                          </p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-nb-outline-variant/20 flex items-center justify-between">
                          <span className="text-xs text-nb-on-surface-variant">
                            Created:{" "}
                            {org.createdAt
                              ? new Date(org.createdAt).toLocaleDateString()
                              : "—"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {org.slug && isPublished && (
                              <Link
                                href={`/o/${org.slug}`}
                                target="_blank"
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-nb-outline-variant/30 px-2.5 text-xs font-semibold text-nb-primary hover:bg-nb-surface-low"
                              >
                                View Site <ExternalLink size={12} />
                              </Link>
                            )}
                            <Link
                              href={`/org/${org.id}`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-nb-surface-low px-2.5 text-xs font-semibold text-nb-on-surface hover:bg-nb-surface-container"
                            >
                              Manage <ArrowUpRight size={12} />
                            </Link>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No organizations found"
                  description={
                    search
                      ? `No organizations matching “${search}”`
                      : "No organizations registered yet."
                  }
                />
              )}
            </div>
          )}

          {/* TAB 3: METRICS & TRAFFIC */}
          {tab === "metrics" && (
            <div className="space-y-4">
              {metrics ? (
                <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      HTTP 2xx (Success)
                    </p>
                    <p className="mt-1 text-2xl font-black text-emerald-600 dark:text-emerald-400">
                      {metrics.status2xx ?? 0}
                    </p>
                  </Card>
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      HTTP 4xx (Client Error)
                    </p>
                    <p className="mt-1 text-2xl font-black text-amber-500">
                      {metrics.status4xx ?? 0}
                    </p>
                  </Card>
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      HTTP 5xx (Server Error)
                    </p>
                    <p className="mt-1 text-2xl font-black text-red-500">
                      {metrics.status5xx ?? 0}
                    </p>
                  </Card>
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      Average Latency
                    </p>
                    <p className="mt-1 text-2xl font-black text-nb-on-surface">
                      {metrics.averageLatencyMs ?? 0} ms
                    </p>
                  </Card>
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      Active Realtime Sockets
                    </p>
                    <p className="mt-1 text-2xl font-black text-nb-primary">
                      {metrics.activeCollaborationConnections ?? 0}
                    </p>
                  </Card>
                  <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                    <p className="text-xs font-bold uppercase tracking-wider text-nb-on-surface-variant">
                      Total Latency Accumulated
                    </p>
                    <p className="mt-1 text-2xl font-black text-nb-on-surface">
                      {metrics.totalLatencyMs ? `${Math.round(metrics.totalLatencyMs / 1000)}s` : "0s"}
                    </p>
                  </Card>
                </div>
                <Card className="p-4 border border-nb-outline-variant/30 bg-nb-surface">
                  <h2 className="text-lg font-bold text-nb-on-surface">Latency by endpoint</h2>
                  <p className="mt-1 text-sm text-nb-on-surface-variant">Completed requests on this Core instance since it started. Streaming requests appear when they close.</p>
                  {metrics.endpoints?.length ? (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead><tr className="border-b border-nb-outline-variant/30 text-nb-on-surface-variant"><th scope="col" className="pb-2 pr-4">Endpoint</th><th scope="col" className="pb-2 pr-4 text-right">Requests</th><th scope="col" className="pb-2 pr-4 text-right">Average</th><th scope="col" className="pb-2 text-right">Maximum</th></tr></thead>
                        <tbody>{metrics.endpoints.map((endpoint) => <tr key={`${endpoint.method} ${endpoint.route}`} className="border-b border-nb-outline-variant/20"><th scope="row" className="py-2 pr-4 font-medium"><span className="font-mono">{endpoint.method} {endpoint.route}</span></th><td className="py-2 pr-4 text-right tabular-nums">{endpoint.requests}</td><td className="py-2 pr-4 text-right tabular-nums">{endpoint.averageLatencyMs} ms</td><td className="py-2 text-right tabular-nums">{endpoint.maxLatencyMs} ms</td></tr>)}</tbody>
                      </table>
                    </div>
                  ) : <p className="mt-4 text-sm text-nb-on-surface-variant">No endpoint requests recorded yet.</p>}
                </Card>
                </>
              ) : (
                <EmptyState title="No metrics available" description="Metrics store has not recorded requests yet." />
              )}
            </div>
          )}

          {/* TAB 4: LOGS */}
          {tab === "logs" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={logService}
                  onChange={(e) => setLogService(e.target.value)}
                  className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-3 py-1.5 text-sm"
                >
                  <option value="all">All services</option>
                  <option value="core">core</option>
                  <option value="website">website</option>
                  <option value="collab">collab</option>
                  <option value="compile">compile</option>
                  <option value="judge">judge</option>
                </select>
                <select
                  value={logSeverity}
                  onChange={(e) => setLogSeverity(e.target.value)}
                  className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-3 py-1.5 text-sm"
                >
                  <option value="ALL">All severities</option>
                  <option value="INFO">INFO+</option>
                  <option value="WARNING">WARNING+</option>
                  <option value="ERROR">ERROR</option>
                </select>
                <input
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search log messages…"
                  className="min-w-[200px] flex-1 rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-3 py-1.5 text-sm"
                />
                <select
                  value={logRange}
                  onChange={(e) => {
                    const next = e.target.value as "1h" | "24h" | "7d" | "custom";
                    setLogRange(next);
                    if (next === "1h") setLogWindowStart(new Date(Date.now() - 60 * 60 * 1000).toISOString());
                    else if (next === "24h") setLogWindowStart(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
                    else if (next === "7d") setLogWindowStart(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
                    setLogPageStack([]);
                  }}
                  className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-3 py-1.5 text-sm"
                >
                  <option value="1h">Last 1 hour</option>
                  <option value="24h">Last 24 hours</option>
                  <option value="7d">Last 7 days</option>
                  <option value="custom">Custom range</option>
                </select>
                {logRange === "custom" && (
                  <>
                    <input
                      type="datetime-local"
                      value={logSince}
                      onChange={(e) => {
                        setLogSince(e.target.value);
                        setLogPageStack([]);
                      }}
                      className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-2 py-1.5 text-xs"
                      aria-label="Start time"
                    />
                    <input
                      type="datetime-local"
                      value={logUntil}
                      onChange={(e) => {
                        setLogUntil(e.target.value);
                        setLogPageStack([]);
                      }}
                      className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-2 py-1.5 text-xs"
                      aria-label="End time"
                    />
                  </>
                )}
                <select
                  value={logLimit}
                  onChange={(e) => {
                    setLogLimit(Number(e.target.value));
                    setLogPageStack([]);
                  }}
                  className="rounded-nb-lg border border-nb-outline-variant/40 bg-nb-surface px-3 py-1.5 text-sm"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={200}>200 / page</option>
                </select>
                <Button size="sm" variant="secondary" onClick={() => setReloadToken((t) => t + 1)}>
                  <RefreshCw size={14} className="mr-1.5" />
                  Refresh
                </Button>
              </div>
              {logsLoading && logs.length === 0 ? (
                <div className="flex min-h-[200px] items-center justify-center">
                  <Spinner size={24} />
                </div>
              ) : logs.length === 0 ? (
                <EmptyState title="No logs found" description="No matching log entries for the selected filters." />
              ) : (
                <div className="divide-y divide-nb-outline-variant/20 rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface">
                  {logs.map((entry, idx) => {
                    const isOpen = expandedLogIdx === idx;
                    const sevClass =
                      entry.severity === "ERROR"
                        ? "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30"
                        : entry.severity === "WARNING"
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30"
                          : entry.severity === "INFO"
                            ? "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30"
                            : "bg-nb-surface-mid text-nb-on-surface-variant border-nb-outline-variant/40";
                    return (
                      <div key={`${entry.timestamp}-${idx}`} className="p-3 text-xs space-y-1.5">
                        <button
                          type="button"
                          onClick={() => setExpandedLogIdx(isOpen ? null : idx)}
                          className="w-full text-left flex flex-col gap-1 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase ${sevClass}`}>
                              {entry.severity}
                            </span>
                            <span className="font-mono font-semibold text-nb-primary">{entry.service}</span>
                            <span className="font-mono text-nb-on-surface-variant" title={entry.timestamp}>
                              {new Date(entry.timestamp).toLocaleString()}
                            </span>
                            {entry.details && (
                              <span className="ml-auto text-[10px] text-nb-on-surface-variant">
                                {isOpen ? "Hide details" : "Show details"}
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-nb-on-surface break-all">{entry.message}</p>
                        </button>
                        {isOpen && entry.details && (
                          <div className="mt-2 space-y-1.5">
                            <div className="flex justify-end">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  void navigator.clipboard.writeText(JSON.stringify(entry.details, null, 2));
                                  showNotification("Copied log JSON", "success");
                                }}
                              >
                                Copy JSON
                              </Button>
                            </div>
                            <pre className="max-h-64 overflow-auto rounded-nb-lg bg-nb-surface-low p-2.5 text-[11px] font-mono text-nb-on-surface-variant border border-nb-outline-variant/20">
                              {JSON.stringify(entry.details, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {(logPageStack.length > 0 || logNextToken) && (
                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={logPageStack.length === 0 || logsLoading}
                    onClick={() => setLogPageStack((s) => s.slice(0, -1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!logNextToken || logsLoading}
                    onClick={() => {
                      if (logNextToken) setLogPageStack((s) => [...s, logNextToken]);
                    }}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmationDialog
        isOpen={Boolean(userToDelete)}
        title="Delete User"
        message={`Are you sure you want to delete user ${userToDelete?.email || userToDelete?.uid}? This cannot be undone.`}
        confirmLabel="Delete User"
        variant="danger"
        onConfirm={() => void confirmDeleteUser()}
        onCancel={() => setUserToDelete(null)}
      />
    </div>
  );
}
