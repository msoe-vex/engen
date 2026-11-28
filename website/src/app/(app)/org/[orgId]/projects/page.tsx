"use client";

import { OrgCatalogManager } from "@/components/org/OrgCatalogManager";
import { useOrgWorkspace } from "@/components/org/OrgWorkspaceContext";

export default function OrgProjectsPage() {
  const { orgId, canManage, setError } = useOrgWorkspace();
  return (
    <OrgCatalogManager
      orgId={orgId}
      section="projects"
      canManage={canManage}
      setError={setError}
    />
  );
}
