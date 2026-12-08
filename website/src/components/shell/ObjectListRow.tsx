"use client";

import { useEffect, useState, type MouseEventHandler, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen, Building2 } from "lucide-react";
import { DropdownMenu, ListRow, type MenuItem } from "@/components/ui";
import { cloudApi } from "@/lib/api/api";

export async function resolveObjectLogo(kind: "organization" | "notebook", orgId: string, notebookId?: string, logoAssetId?: string) {
  if (kind === "notebook") {
    if (!notebookId || !logoAssetId) return undefined;
    return (await cloudApi.getAssetUrl(orgId, notebookId, logoAssetId)).url;
  }
  // Membership summaries do not contain public-page logo metadata.
  const assetId = logoAssetId || (await cloudApi.getOrg(orgId)).publicPage?.logoAssetId;
  return assetId ? (await cloudApi.getOrgAssetUrl(orgId, assetId)).url : undefined;
}

/** Shared organization/notebook row; logos use the authenticated asset APIs. */
export function ObjectListRow({
  kind, orgId, notebookId, logoAssetId, href, title, subtitle, badge, items, onContextMenu, showArrow = false,
}: {
  kind: "organization" | "notebook";
  orgId: string;
  notebookId?: string;
  logoAssetId?: string;
  href: string;
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  items: MenuItem[];
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  showArrow?: boolean;
}) {
  const key = `${kind}:${orgId}:${notebookId || ""}:${logoAssetId || ""}`;
  const [image, setImage] = useState<{ key: string; url: string } | null>(null);
  const imageUrl = image?.key === key ? image.url : undefined;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const url = await resolveObjectLogo(kind, orgId, notebookId, logoAssetId);
        if (!cancelled && url) setImage({ key, url });
      } catch {
        // Missing or inaccessible logos fall back to the object icon.
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [key, kind, orgId, notebookId, logoAssetId]);

  const Icon = kind === "notebook" ? BookOpen : Building2;
  return (
    <ListRow interactive className="min-w-0 gap-2 p-3 sm:gap-4 sm:p-4" onContextMenu={onContextMenu}>
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-nb-lg ${kind === "notebook" ? "bg-nb-tertiary/10 text-nb-tertiary" : "bg-nb-primary/10 text-nb-primary"}`}>
          {imageUrl ? <Image unoptimized src={imageUrl} alt="" width={40} height={40} className="h-full w-full object-cover" onError={() => setImage(null)} /> : <Icon size={18} aria-hidden />}
        </span>
        <span className="block min-w-0 flex-1">
          <span className="block min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] font-semibold text-nb-on-surface">{title} {badge}</span>
          {subtitle && <span className="block min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] text-nb-caption text-nb-on-surface-variant">{subtitle}</span>}
        </span>
        {showArrow && <ArrowRight size={16} className="hidden shrink-0 text-nb-on-surface-variant opacity-50 sm:block" aria-hidden />}
      </Link>
      {items.length > 0 && <DropdownMenu items={items} />}
    </ListRow>
  );
}
