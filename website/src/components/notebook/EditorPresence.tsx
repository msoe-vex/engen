"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { cloudApi, type MemberSummary } from "@/lib/api/api";
import type { EditorPeer } from "@/lib/workspace/editorChromeStore";

export async function resolveMemberImages(orgId: string, members: MemberSummary[], userIds: string[]) {
  const ids = new Set(userIds);
  const results = await Promise.all(members.filter((member) => ids.has(member.uid) && member.imageAssetId).map(async (member) => {
    try {
      const { url } = await cloudApi.getOrgAssetUrl(orgId, member.imageAssetId!);
      return [member.uid, url] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(results.filter((result) => result !== null));
}

export function EditorPresence({ orgId, peers }: { orgId: string; peers: EditorPeer[] }) {
  const [members, setMembers] = useState<{ orgId: string; items: MemberSummary[] } | null>(null);
  const [images, setImages] = useState<{ orgId: string; urls: Record<string, string> } | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const userIds = JSON.stringify(peers.flatMap((peer) => peer.userId ? [peer.userId] : []).sort());

  useEffect(() => {
    let cancelled = false;
    void cloudApi.listMembers(orgId).then((items) => {
      if (!cancelled) setMembers({ orgId, items });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [orgId]);

  useEffect(() => {
    if (!members || members.orgId !== orgId) return;
    let cancelled = false;
    void resolveMemberImages(orgId, members.items, JSON.parse(userIds)).then((urls) => {
      if (!cancelled) setImages({ orgId, urls });
    });
    return () => { cancelled = true; };
  }, [members, orgId, userIds]);

  if (!peers.length) return null;
  return (
    <details className="relative">
      <summary className="flex min-h-9 cursor-pointer list-none items-center -space-x-1.5 rounded focus-visible:outline-2 focus-visible:outline-nb-primary" aria-label={`${peers.length} other editors present`}>
        {peers.slice(0, 3).map((peer) => {
          const image = peer.userId && images?.orgId === orgId ? images.urls[peer.userId] : undefined;
          return (
            <span key={peer.clientId} title={peer.name} className="inline-flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border-2 border-nb-surface text-[9px] font-bold text-white" style={{ backgroundColor: peer.color }}>
              {image && failed[peer.userId!] !== image ? (
                <Image unoptimized src={image} alt="" width={24} height={24} className="h-full w-full object-cover" onError={() => setFailed((prev) => ({ ...prev, [peer.userId!]: image }))} />
              ) : peer.name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase() || "?"}
            </span>
          );
        })}
        {peers.length > 3 && <span className="rounded-full bg-nb-surface-low px-1 text-xs font-semibold">+{peers.length - 3}</span>}
      </summary>
      <div className="absolute left-0 top-full z-50 min-w-40 rounded-nb-lg border border-nb-outline-variant/30 bg-nb-surface p-2 text-xs shadow-nb-lg">
        {peers.map((peer) => <div key={peer.clientId} className="break-words py-1">{peer.name}</div>)}
      </div>
    </details>
  );
}
