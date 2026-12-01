import { Shield } from "lucide-react";
import { LegalDocumentPage } from "@/components/pages/LegalDocument";
import { loadLegalMarkdown } from "@/lib/legal/loadLegalMarkdown";

export const metadata = {
  title: "Privacy Policy | ENGen",
  description: "Privacy Policy for ENGen Cloud Engineering Notebook Platform",
};

export default function PrivacyPolicyPage() {
  const content = loadLegalMarkdown("privacy-policy");

  return (
    <LegalDocumentPage
      badge="Official Policy"
      badgeIcon={<Shield className="h-4 w-4 text-nb-primary" />}
      content={content}
      alternateHref="/terms"
      alternateLabel="View Terms of Service"
    />
  );
}
