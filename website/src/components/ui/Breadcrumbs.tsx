"use client";

import Link from "next/link";
import { cn } from "./cn";
import { DropdownMenu } from "./DropdownMenu";

export type Crumb = { label: string; href?: string };

export function Breadcrumbs({
  items,
  className,
  compactOnMobile = false,
  onNavigate,
}: {
  items: Crumb[];
  className?: string;
  compactOnMobile?: boolean;
  onNavigate?: (href: string) => void;
}) {
  return (
    <>
    {compactOnMobile && items.length > 0 && (
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1 md:hidden">
        {items.length > 1 ? <DropdownMenu
          className="min-w-0 flex-1"
          ariaLabel={`${items[items.length - 1]?.label}: show breadcrumb path`}
          align="left"
          trigger={<span className="min-w-0 truncate">{items[items.length - 1]?.label}</span>}
          triggerCurrent="page"
          triggerClassName="h-11 w-full min-w-0 justify-start rounded-nb-lg text-left text-nb-label font-medium text-nb-on-surface hover:bg-nb-surface-low"
          items={items.map((item, index) => ({
            id: `${index}-${item.label}`,
            label: index === items.length - 1 ? `Current: ${item.label}` : item.label,
            onSelect: item.href ? () => onNavigate?.(item.href!) : undefined,
          }))}
        /> : <span className="min-w-0 flex-1 truncate text-nb-label font-medium text-nb-on-surface" aria-current="page">
          {items[items.length - 1]?.label}
        </span>}
      </nav>
    )}
    <nav
      aria-label="Breadcrumb"
      className={cn(
        "flex flex-wrap items-center gap-1.5 text-nb-label font-medium text-nb-on-surface-variant",
        compactOnMobile && "hidden min-w-0 md:flex md:flex-nowrap",
        className
      )}
    >
      {items.map((item, i) => (
        <span key={`${item.label}-${i}`} className="flex min-w-0 max-w-full items-center gap-1.5">
          {i > 0 && <span className="opacity-40">/</span>}
          {item.href ? (
            <Link href={item.href} className="min-w-0 break-words normal-case hover:text-nb-primary md:max-w-[12rem] md:truncate">
              {item.label}
            </Link>
          ) : (
            <span className="min-w-0 break-words normal-case text-nb-on-surface md:max-w-[14rem] md:truncate">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
    </>
  );
}
