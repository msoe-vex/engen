"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  FileText,
  Gavel,
  Printer,
  Settings,
  Trash2,
  Users,
  Ellipsis,
} from "lucide-react";
import type { WorkspaceHeaderNavItem } from "@/lib/workspace/workspaceHeaderStore";
import { DropdownMenu } from "@/components/ui/DropdownMenu";

const ICONS: Record<string, typeof FileText> = {
  entries: FileText,
  schedule: CalendarDays,
  compile: Printer,
  judge: Gavel,
  members: Users,
  trash: Trash2,
  setup: Settings,
};

export function mobileNotebookSections(items: WorkspaceHeaderNavItem[]) {
  return { primary: items.slice(0, 4), more: items.slice(4) };
}

/** Slim horizontal strip for ≥ md (under AppChrome). */
export function NotebookSectionStrip({
  items,
  activeId,
}: {
  items: WorkspaceHeaderNavItem[];
  activeId: string;
}) {
  if (items.length === 0) return null;
  return (
    <nav
      className="hidden shrink-0 items-center gap-0.5 border-b border-nb-outline-variant/30 bg-nb-surface px-2 py-1 md:flex"
      aria-label="Notebook sections"
    >
      {items.map((item) => {
        const active = activeId === item.id;
        const Icon = ICONS[item.id] ?? FileText;
        return (
          <Link
            key={item.id || item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-nb-lg px-3 py-1.5 text-nb-label font-semibold transition-colors ${
              active
                ? "bg-nb-primary/10 text-nb-primary"
                : "text-nb-on-surface-variant hover:bg-nb-surface-low hover:text-nb-on-surface"
            }`}
          >
            <Icon size={14} strokeWidth={active ? 2.25 : 1.75} aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Bottom tab bar for &lt; md (thumb reach). */
export function NotebookSectionBottomTabs({
  items,
  activeId,
}: {
  items: WorkspaceHeaderNavItem[];
  activeId: string;
}) {
  const router = useRouter();
  if (items.length === 0) return null;
  const { primary, more } = mobileNotebookSections(items);
  const activeMore = more.find((item) => item.id === activeId);
  return (
    <nav
      className="flex min-w-0 shrink-0 border-t border-nb-outline-variant/30 bg-nb-surface/95 backdrop-blur-md md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      aria-label="Notebook sections"
    >
      {primary.map((item) => {
        const active = activeId === item.id;
        const Icon = ICONS[item.id] ?? FileText;
        return (
          <Link
            key={item.id || item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-semibold whitespace-nowrap transition-colors ${
              active
                ? "text-nb-primary"
                : "text-nb-on-surface-variant hover:text-nb-on-surface"
            }`}
          >
            <Icon size={18} strokeWidth={active ? 2.25 : 1.75} aria-hidden />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
      {more.length > 0 && <DropdownMenu
        className="min-w-0 flex-1"
        ariaLabel={activeMore ? `More notebook sections, current: ${activeMore.label}` : "More notebook sections"}
        triggerCurrent={activeMore ? "page" : undefined}
        triggerClassName={`flex min-h-12 w-full flex-col justify-center gap-0.5 px-1 py-1.5 text-[10px] font-semibold ${activeMore ? "text-nb-primary" : "text-nb-on-surface-variant"}`}
        trigger={<><Ellipsis size={18} /><span>More</span></>}
        items={more.map((item) => {
          const Icon = ICONS[item.id] ?? FileText;
          return {
            id: item.id,
            label: item.id === activeId ? `${item.label} (current)` : item.label,
            icon: <Icon size={16} />,
            onSelect: () => router.push(item.href),
          };
        })}
      />}
    </nav>
  );
}
