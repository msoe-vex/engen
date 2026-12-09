import { Plus } from "lucide-react";
import { Button } from "@/components/ui";

export function canCreateOrganization(profile: { platformRole?: string } | null | undefined): boolean {
  return profile?.platformRole === "service_admin";
}

export function OrgCreationButton({ canCreate, onClick }: { canCreate: boolean; onClick: () => void }) {
  if (!canCreate) return null;
  return (
    <Button size="sm" variant="primary" onClick={onClick}>
      <Plus size={14} /> Create organization
    </Button>
  );
}

export function orgCreationError(error: unknown): string {
  if (error && typeof error === "object" && "status" in error && error.status === 403) {
    return "Only service administrators can create organizations. Contact a service administrator for help.";
  }
  return error instanceof Error ? error.message : "Could not create the organization. Please try again.";
}
