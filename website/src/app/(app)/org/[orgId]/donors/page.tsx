"use client";

import { OrgCatalogManager } from "@/components/org/OrgCatalogManager";
import { useOrgWorkspace } from "@/components/org/OrgWorkspaceContext";

export default function OrgDonorsPage() {
  const { orgId, canManage, setError } = useOrgWorkspace();
  return (
    <OrgCatalogManager
      orgId={orgId}
      section="donors"
      canManage={canManage}
      setError={setError}
    />
  );
}
