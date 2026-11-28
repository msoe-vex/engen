"use client";

import { OrgCatalogManager } from "@/components/org/OrgCatalogManager";
import { useOrgWorkspace } from "@/components/org/OrgWorkspaceContext";

export default function OrgEventsPage() {
  const { orgId, canManage, setError } = useOrgWorkspace();
  return (
    <OrgCatalogManager
      orgId={orgId}
      section="events"
      canManage={canManage}
      setError={setError}
    />
  );
}
