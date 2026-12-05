"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";
import type { ProjectPhase } from "@engineering-notebook/shared";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import { useNotebookWorkspace } from "@/components/notebook/NotebookWorkspaceContext";
import { isEntryTrashed } from "@/components/notebook/notebook-types";
import { Button, ContextMenu, DropdownMenu, EmptyState, Select, TextField, type MenuItem } from "@/components/ui";
import { getTrashItemActions } from "@/lib/objectActions";
import { showNotification } from "@/components/overlays/Notification";
import {
  cloudApi,
  type NotebookMemberSummary,
  type RubricRecord,
} from "@/lib/api/api";
import { formatEntryListDate } from "@/lib/utils";
import { matchesTrashFilter, type TrashType } from "@/lib/notebook/trashFilter";
import type { CompileExportSummary, JudgmentRecord } from "@/lib/api/api";

export default function NotebookTrashPage() {
  const router = useRouter();
  const {
    orgId,
    notebookId,
    entries,
    folders,
    notebookSummary,
    isArchived,
    refresh,
    setEntries,
    setError,
  } = useNotebookWorkspace();
  const basePath = `/org/${orgId}/notebook/${notebookId}`;
  const [purgeId, setPurgeId] = useState<string | null>(null);
  const [purgeRubricId, setPurgeRubricId] = useState<string | null>(null);
  const [purgeMemberId, setPurgeMemberId] = useState<string | null>(null);
  const [purgePhaseId, setPurgePhaseId] = useState<string | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [trashedRubrics, setTrashedRubrics] = useState<RubricRecord[]>([]);
  const [trashedMembers, setTrashedMembers] = useState<NotebookMemberSummary[]>([]);
  const [trashedGrades, setTrashedGrades] = useState<JudgmentRecord[]>([]);
  const [trashedPublications, setTrashedPublications] = useState<CompileExportSummary[]>([]);
  const [filter, setFilter] = useState<{ type: "all" | TrashType; name: string; from: string; to: string }>({ type: "all", name: "", from: "", to: "" });
  const [purgeObject, setPurgeObject] = useState<{ type: "grade" | "publication"; id: string } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const trashed = useMemo(
    () =>
      Object.entries(entries)
        .filter(([, e]) => isEntryTrashed(e))
        .sort((a, b) =>
          String(b[1].deletedAt || "").localeCompare(String(a[1].deletedAt || ""))
        ),
    [entries]
  );

  const trashedPhases = useMemo(() => {
    const phases = (notebookSummary?.phases || {}) as Record<string, ProjectPhase>;
    return Object.entries(phases)
      .filter(([, p]) => Boolean(p.deletedAt))
      .sort((a, b) =>
        String(b[1].deletedAt || "").localeCompare(String(a[1].deletedAt || ""))
      );
  }, [notebookSummary?.phases]);

  const refreshRubrics = useCallback(() => {
    return cloudApi
      .listRubrics(orgId, notebookId, { trashed: true })
      .then(setTrashedRubrics)
      .catch((err) => setError((err as Error).message));
  }, [orgId, notebookId, setError]);

  const refreshMembers = useCallback(() => {
    return cloudApi
      .listNotebookMembers(orgId, notebookId, { trashed: true })
      .then(setTrashedMembers)
      .catch((err) => setError((err as Error).message));
  }, [orgId, notebookId, setError]);

  const refreshOther = useCallback(() => Promise.all([
    cloudApi.listJudgments(orgId, notebookId, { trashed: true }).then(setTrashedGrades),
    cloudApi.listCompileExports(orgId, notebookId, { trashed: true }).then((result) => setTrashedPublications(result.exports)),
  ]).catch((err) => setError((err as Error).message)), [orgId, notebookId, setError]);

  useEffect(() => {
    void refreshRubrics();
    void refreshMembers();
    void refreshOther();
  }, [refreshRubrics, refreshMembers, refreshOther]);

  const totalCount =
    trashed.length + trashedRubrics.length + trashedMembers.length + trashedPhases.length + trashedGrades.length + trashedPublications.length;

  const visibleEntries = trashed.filter(([, e]) => matchesTrashFilter("entry", e.title || "Untitled", e.deletedAt, filter));
  const visibleRubrics = trashedRubrics.filter((r) => matchesTrashFilter("rubric", r.name || "Untitled rubric", r.deletedAt, filter));
  const visibleGrades = trashedGrades.filter((g) => matchesTrashFilter("grade", g.rubricName || "Grade", g.deletedAt, filter));
  const visiblePublications = trashedPublications.filter((p) => matchesTrashFilter("publication", p.label || "Publication", p.deletedAt, filter));
  const visibleMembers = trashedMembers.filter((m) => matchesTrashFilter("contributor", m.name || "Contributor", m.deletedAt, filter));
  const visiblePhases = trashedPhases.filter(([, p]) => matchesTrashFilter("phase", p.name || "Phase", p.deletedAt, filter));
  const visibleCount = visibleEntries.length + visibleRubrics.length + visibleGrades.length + visiblePublications.length + visibleMembers.length + visiblePhases.length;

  function changeObject(type: "grade" | "publication", id: string, action: "restore" | "purge") {
    setBusy(true);
    const request = type === "grade"
      ? action === "restore" ? cloudApi.restoreJudgment(orgId, notebookId, id) : cloudApi.purgeJudgment(orgId, notebookId, id)
      : action === "restore" ? cloudApi.restoreCompileExport(orgId, notebookId, id) : cloudApi.purgeCompileExport(orgId, notebookId, id);
    void request.then(() => { void refreshOther(); refresh(); showNotification(action === "restore" ? "Item restored" : "Item permanently deleted", "success"); })
      .catch((err) => setError((err as Error).message)).finally(() => setBusy(false));
  }

  function folderLabel(folderId: string | null | undefined) {
    if (!folderId) return "Root";
    return folders[folderId]?.name || "Root";
  }

  function restoreOne(id: string) {
    setBusy(true);
    setEntries?.((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      return { ...prev, [id]: { ...cur, deletedAt: null } };
    });
    void cloudApi
      .restoreEntry(orgId, notebookId, id)
      .then(() => {
        refresh();
        showNotification("Entry restored", "success");
      })
      .catch((err) => {
        setError((err as Error).message);
        refresh();
      })
      .finally(() => setBusy(false));
  }

  function restoreRubric(id: string) {
    setBusy(true);
    void cloudApi
      .restoreRubric(orgId, notebookId, id)
      .then(() => {
        void refreshRubrics();
        showNotification("Rubric restored", "success", {
          action: {
            label: "Open Judge",
            onClick: () => router.push(`${basePath}/judge/rubric`),
          },
        });
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function purgeOne(id: string) {
    setBusy(true);
    setEntries?.((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    void cloudApi
      .purgeEntry(orgId, notebookId, id)
      .then(() => {
        refresh();
        showNotification("Entry permanently deleted", "success");
      })
      .catch((err) => {
        setError((err as Error).message);
        refresh();
      })
      .finally(() => setBusy(false));
  }

  function purgeRubric(id: string) {
    setBusy(true);
    void cloudApi
      .purgeRubric(orgId, notebookId, id)
      .then(() => {
        void refreshRubrics();
        showNotification("Rubric permanently deleted", "success");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function restoreMember(id: string) {
    setBusy(true);
    void cloudApi
      .restoreNotebookMember(orgId, notebookId, id)
      .then(() => {
        void refreshMembers();
        showNotification("Contributor restored", "success");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function purgeMember(id: string) {
    setBusy(true);
    void cloudApi
      .purgeNotebookMember(orgId, notebookId, id)
      .then(() => {
        void refreshMembers();
        showNotification("Contributor permanently deleted", "success");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function restorePhase(id: string) {
    const phases = { ...((notebookSummary?.phases || {}) as Record<string, ProjectPhase>) };
    const cur = phases[id];
    if (!cur) return;
    setBusy(true);
    phases[id] = { ...cur, deletedAt: null };
    void cloudApi
      .patchNotebook(orgId, notebookId, { phases })
      .then(() => {
        refresh();
        showNotification("Phase restored", "success");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function purgePhase(id: string) {
    const phases = { ...((notebookSummary?.phases || {}) as Record<string, ProjectPhase>) };
    if (!(id in phases)) return;
    setBusy(true);
    delete phases[id];
    void cloudApi
      .patchNotebook(orgId, notebookId, { phases })
      .then(() => {
        refresh();
        showNotification("Phase permanently deleted", "success");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false));
  }

  function emptyTrash() {
    const entryIds = trashed.map(([id]) => id);
    const rubricIds = trashedRubrics.map((r) => r.id);
    const memberIds = trashedMembers.map((m) => m.id);
    const phaseIds = trashedPhases.map(([id]) => id);
    const gradeIds = trashedGrades.map((g) => g.id);
    const publicationIds = trashedPublications.map((p) => p.id);
    if (!entryIds.length && !rubricIds.length && !memberIds.length && !phaseIds.length && !gradeIds.length && !publicationIds.length) {
      return;
    }
    setBusy(true);
    setEntries?.((prev) => {
      const next = { ...prev };
      for (const id of entryIds) delete next[id];
      return next;
    });
    const phases = { ...((notebookSummary?.phases || {}) as Record<string, ProjectPhase>) };
    for (const id of phaseIds) delete phases[id];
    void Promise.all([
      ...entryIds.map((id) => cloudApi.purgeEntry(orgId, notebookId, id)),
      ...rubricIds.map((id) => cloudApi.purgeRubric(orgId, notebookId, id)),
      ...memberIds.map((id) => cloudApi.purgeNotebookMember(orgId, notebookId, id)),
      ...gradeIds.map((id) => cloudApi.purgeJudgment(orgId, notebookId, id)),
      ...publicationIds.map((id) => cloudApi.purgeCompileExport(orgId, notebookId, id)),
      phaseIds.length
        ? cloudApi.patchNotebook(orgId, notebookId, { phases })
        : Promise.resolve(null),
    ])
      .then(() => {
        refresh();
        void refreshRubrics();
        void refreshMembers();
        void refreshOther();
        showNotification("Trash emptied", "success");
      })
      .catch((err) => {
        setError((err as Error).message);
        refresh();
        void refreshRubrics();
        void refreshMembers();
        void refreshOther();
      })
      .finally(() => setBusy(false));
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      {isArchived && (
        <div className="rounded-nb-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs font-medium text-amber-900 dark:text-amber-200">
          <strong>This notebook is archived.</strong> Trashed entries and rubrics cannot be restored or permanently deleted.
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-nb-title font-semibold text-nb-on-surface">Trash</h1>
          <p className="mt-1 text-nb-body text-nb-on-surface-variant">
            Deleted entries, rubrics, grades, and publications stay here until you restore
            them or delete them forever.
          </p>
        </div>
        {totalCount > 0 && !isArchived && (
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={() => setEmptyOpen(true)}
          >
            <Trash2 size={14} /> Empty trash
          </Button>
        )}
      </div>

      {totalCount > 0 && <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Search by name" value={filter.name} onChange={(event) => setFilter((prev) => ({ ...prev, name: event.target.value }))} />
        <Select label="Object type" value={filter.type} onChange={(event) => setFilter((prev) => ({ ...prev, type: event.target.value as "all" | TrashType }))}>
          <option value="all">All types</option><option value="entry">Entries</option><option value="rubric">Rubrics</option><option value="grade">Grades</option><option value="publication">Publications</option>
          {trashedMembers.length > 0 && <option value="contributor">Legacy contributors</option>}{trashedPhases.length > 0 && <option value="phase">Legacy phases</option>}
        </Select>
        <TextField label="Deleted on or after" type="date" value={filter.from} onChange={(event) => setFilter((prev) => ({ ...prev, from: event.target.value }))} />
        <TextField label="Deleted on or before" type="date" value={filter.to} onChange={(event) => setFilter((prev) => ({ ...prev, to: event.target.value }))} />
      </div>}

      {visibleCount > 0 ? (
        <ul className="divide-y divide-nb-outline-variant/20 overflow-hidden rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface">
          {visibleEntries.map(([id, e]) => {
            const items = getTrashItemActions(e, {
              canManage: !busy && !isArchived,
              onRestore: () => restoreOne(id),
              onDeleteForever: () => setPurgeId(id),
            });
            return (
            <li
              key={`entry-${id}`}
              className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-nb-body"
              onContextMenu={(event) => {
                if (!items.length) return;
                event.preventDefault();
                setCtx({ x: event.clientX, y: event.clientY, items });
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-nb-on-surface">
                  {e.title || "Untitled"}
                  {e.isTemplate ? (
                    <span className="ml-2 text-nb-caption font-normal text-nb-on-surface-variant">
                      Template
                    </span>
                  ) : (
                    <span className="ml-2 text-nb-caption font-normal text-nb-on-surface-variant">
                      Entry
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-nb-caption text-nb-on-surface-variant">
                  {folderLabel(e.folderId)}
                  {e.deletedAt
                    ? ` · Deleted ${formatEntryListDate(e.deletedAt.slice(0, 10))}`
                    : null}
                </div>
              </div>
              {items.length > 0 && <DropdownMenu items={items} />}
            </li>
          ); })}
          {visibleRubrics.map((r) => {
            const items = getTrashItemActions(r, {
              canManage: !busy && !isArchived,
              onRestore: () => restoreRubric(r.id),
              onDeleteForever: () => setPurgeRubricId(r.id),
            });
            return (
            <li
              key={`rubric-${r.id}`}
              className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-nb-body"
              onContextMenu={(event) => {
                if (!items.length) return;
                event.preventDefault();
                setCtx({ x: event.clientX, y: event.clientY, items });
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-nb-on-surface">
                  {r.name || "Untitled rubric"}
                  <span className="ml-2 text-nb-caption font-normal text-nb-on-surface-variant">
                    Rubric
                  </span>
                </div>
                <div className="mt-0.5 text-nb-caption text-nb-on-surface-variant">
                  {r.matrix
                    ? `${r.matrix.categories.length} criteria · ${r.matrix.totalMaxPoints} pts`
                    : r.status || "—"}
                  {r.deletedAt
                    ? ` · Deleted ${formatEntryListDate(r.deletedAt.slice(0, 10))}`
                    : null}
                </div>
              </div>
              {items.length > 0 && <DropdownMenu items={items} />}
            </li>
          ); })}
          {[...visibleGrades.map((g) => ({ type: "grade" as const, id: g.id, name: g.rubricName || "Grade", deletedAt: g.deletedAt })), ...visiblePublications.map((p) => ({ type: "publication" as const, id: p.id, name: p.label || "Publication", deletedAt: p.deletedAt }))].map((item) => {
            const items = getTrashItemActions(item, { canManage: !busy && !isArchived, onRestore: () => changeObject(item.type, item.id, "restore"), onDeleteForever: () => setPurgeObject({ type: item.type, id: item.id }) });
            return <li key={`${item.type}-${item.id}`} className="flex items-center gap-2 px-3 py-2.5" onContextMenu={(event) => { if (!items.length) return; event.preventDefault(); setCtx({ x: event.clientX, y: event.clientY, items }); }}>
              <div className="min-w-0 flex-1"><div className="break-words font-medium">{item.name} <span className="text-nb-caption font-normal text-nb-on-surface-variant">{item.type === "grade" ? "Grade" : "Publication"}</span></div><div className="text-nb-caption text-nb-on-surface-variant">{item.deletedAt ? `Deleted ${formatEntryListDate(item.deletedAt.slice(0, 10))}` : null}</div></div>
              {items.length > 0 && <DropdownMenu items={items} />}
            </li>;
          })}
          {visibleMembers.map((m) => (
            <li
              key={`member-${m.id}`}
              className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-nb-body"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-nb-on-surface">
                  {m.name || "Contributor"}
                  <span className="ml-2 text-nb-caption font-normal text-nb-on-surface-variant">
                    Contributor
                  </span>
                </div>
                <div className="mt-0.5 text-nb-caption text-nb-on-surface-variant">
                  {m.role || "—"}
                  {m.deletedAt
                    ? ` · Deleted ${formatEntryListDate(m.deletedAt.slice(0, 10))}`
                    : null}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || isArchived}
                  onClick={() => restoreMember(m.id)}
                >
                  <RotateCcw size={14} /> Restore
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-nb-danger"
                  disabled={busy || isArchived}
                  onClick={() => setPurgeMemberId(m.id)}
                >
                  Delete forever
                </Button>
              </div>
            </li>
          ))}
          {visiblePhases.map(([id, p]) => (
            <li
              key={`phase-${id}`}
              className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-nb-body"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-nb-on-surface">
                  {p.name || "Phase"}
                  <span className="ml-2 text-nb-caption font-normal text-nb-on-surface-variant">
                    Phase
                  </span>
                </div>
                <div className="mt-0.5 text-nb-caption text-nb-on-surface-variant">
                  {p.deletedAt
                    ? `Deleted ${formatEntryListDate(String(p.deletedAt).slice(0, 10))}`
                    : null}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || isArchived}
                  onClick={() => restorePhase(id)}
                >
                  <RotateCcw size={14} /> Restore
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-nb-danger"
                  disabled={busy || isArchived}
                  onClick={() => setPurgePhaseId(id)}
                >
                  Delete forever
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title={totalCount ? "No matching items" : "Trash is empty"}
          description={totalCount ? "Try changing the filters." : "Deleted entries, rubrics, grades, and publications appear here."}
          action={
            <Button size="sm" variant="secondary" onClick={() => router.push(basePath)}>
              Back to entries
            </Button>
          }
        />
      )}

      <ContextMenu
        open={Boolean(ctx)}
        x={ctx?.x ?? 0}
        y={ctx?.y ?? 0}
        items={ctx?.items ?? []}
        onClose={() => setCtx(null)}
      />
      <ConfirmationDialog isOpen={Boolean(purgeObject)} title="Delete permanently?" message="This item cannot be recovered after it is permanently deleted." confirmLabel="Delete permanently" variant="danger" onCancel={() => setPurgeObject(null)} onConfirm={() => { const item = purgeObject; setPurgeObject(null); if (item) changeObject(item.type, item.id, "purge"); }} />
      <ConfirmationDialog
        isOpen={Boolean(purgeId)}
        title="Delete forever?"
        message="This permanently removes the entry and its content. This cannot be undone."
        confirmLabel="Delete forever"
        variant="danger"
        onCancel={() => setPurgeId(null)}
        onConfirm={() => {
          const id = purgeId;
          setPurgeId(null);
          if (id) purgeOne(id);
        }}
      />

      <ConfirmationDialog
        isOpen={Boolean(purgeRubricId)}
        title="Delete rubric forever?"
        message="This permanently removes the rubric and its source file. Past grades are kept. This cannot be undone."
        confirmLabel="Delete forever"
        variant="danger"
        onCancel={() => setPurgeRubricId(null)}
        onConfirm={() => {
          const id = purgeRubricId;
          setPurgeRubricId(null);
          if (id) purgeRubric(id);
        }}
      />

      <ConfirmationDialog
        isOpen={Boolean(purgeMemberId)}
        title="Delete contributor forever?"
        message="This permanently removes the contributor from the notebook roster."
        confirmLabel="Delete forever"
        variant="danger"
        onCancel={() => setPurgeMemberId(null)}
        onConfirm={() => {
          const id = purgeMemberId;
          setPurgeMemberId(null);
          if (id) purgeMember(id);
        }}
      />

      <ConfirmationDialog
        isOpen={Boolean(purgePhaseId)}
        title="Delete phase forever?"
        message="Entries that still reference this phase will keep the id until you change them. This cannot be undone."
        confirmLabel="Delete forever"
        variant="danger"
        onCancel={() => setPurgePhaseId(null)}
        onConfirm={() => {
          const id = purgePhaseId;
          setPurgePhaseId(null);
          if (id) purgePhase(id);
        }}
      />

      <ConfirmationDialog
        isOpen={emptyOpen}
        title="Empty trash?"
        message={`Permanently delete all ${totalCount} items in Trash, including items hidden by filters? This cannot be undone.`}
        confirmLabel="Empty trash"
        variant="danger"
        onCancel={() => setEmptyOpen(false)}
        onConfirm={() => {
          setEmptyOpen(false);
          emptyTrash();
        }}
      />
    </div>
  );
}
