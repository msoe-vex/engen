"use client";

/** NotebookShell registers workspace chrome into AppChrome (single top bar). */

import type { MenuItem } from "@/components/ui/menuTypes";

export type WorkspaceHeaderNavItem = {
  id: string;
  label: string;
  href: string;
};

export type WorkspaceHeaderState = {
  orgId: string;
  notebookId: string;
  orgName: string;
  notebookName: string;
  isArchived?: boolean;
  menuItems: MenuItem[];
  onImport?: () => void;
} | null;

type Listener = () => void;

let state: WorkspaceHeaderState = null;
const listeners = new Set<Listener>();

export function getWorkspaceHeader(): WorkspaceHeaderState {
  return state;
}

export function setWorkspaceHeader(next: WorkspaceHeaderState) {
  state = next;
  listeners.forEach((l) => l());
}

export function subscribeWorkspaceHeader(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
