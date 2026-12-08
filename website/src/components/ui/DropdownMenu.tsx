"use client";

import { MoreVertical } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./IconButton";
import { MenuList } from "./MenuList";
import type { MenuItem } from "./menuTypes";
import { cn } from "./cn";

export type { MenuItem } from "./menuTypes";

export function DropdownMenu({
  items,
  align = "right",
  className,
  trigger,
  triggerClassName,
  triggerCurrent,
  ariaLabel = "More actions",
}: {
  items: MenuItem[];
  align?: "left" | "right";
  className?: string;
  /** Custom trigger; defaults to ⋮ icon button. */
  trigger?: ReactNode;
  triggerClassName?: string;
  triggerCurrent?: "page";
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const anchor = rootRef.current?.getBoundingClientRect();
      const menu = menuRef.current?.getBoundingClientRect();
      if (!anchor || !menu) return;
      const left = align === "right" ? anchor.right - menu.width : anchor.left;
      setPosition({
        left: Math.max(8, Math.min(left, window.innerWidth - menu.width - 8)),
        top: anchor.bottom + menu.height + 4 <= window.innerHeight - 8
          ? anchor.bottom + 4
          : Math.max(8, anchor.top - menu.height - 4),
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, align, items]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      {trigger ? (
        <button
          type="button"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-current={triggerCurrent}
          className={cn("inline-flex items-center", triggerClassName)}
          onClick={() => setOpen((v) => !v)}
        >
          {trigger}
        </button>
      ) : (
        <IconButton
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => setOpen((v) => !v)}
        >
          <MoreVertical size={16} />
        </IconButton>
      )}
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ top: position.top, left: position.left }}
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const actions = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
            if (!actions.length) return;
            event.preventDefault();
            const current = actions.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === "Home" ? 0 : event.key === "End" ? actions.length - 1 : event.key === "ArrowDown" ? (current + 1) % actions.length : (current - 1 + actions.length) % actions.length;
            actions[next]?.focus();
          }}
          className={cn(
            "fixed z-[1000] max-h-[calc(100vh-1rem)] min-w-44 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-nb-outline-variant/30 bg-nb-surface py-1 shadow-nb-lg"
          )}
        >
          <MenuList
            items={items}
            onItemSelect={(item) => {
              setOpen(false);
              item.onSelect?.();
            }}
          />
        </div>, document.body
      )}
    </div>
  );
}
