import { FileText } from "lucide-react";
import { LegalDocumentPage } from "@/components/pages/LegalDocument";
import { loadLegalMarkdown } from "@/lib/legal/loadLegalMarkdown";

export const metadata = {
  title: "Terms of Service | ENGen",
  description: "Terms of Service for ENGen Cloud Engineering Notebook Platform",
};

export default function TermsOfServicePage() {
  const content = loadLegalMarkdown("terms-of-service");

  return (
    <LegalDocumentPage
      badge="Official Agreement"
      badgeIcon={<FileText className="h-4 w-4 text-nb-primary" />}
      content={content}
      alternateHref="/privacy"
      alternateLabel="View Privacy Policy"
    />
  );
}
