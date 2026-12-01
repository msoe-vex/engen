import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui";

function LegalMarkdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h1: ({ children }) => (
          <h1 className="text-3xl font-black tracking-tight text-nb-on-surface sm:text-4xl mb-3">
            {children}
          </h1>
        ),
        h2: ({ children }) => (
          <h2 className="text-xl font-bold text-nb-on-surface mt-12 mb-4 scroll-mt-24 first:mt-0 sm:text-2xl">
            {children}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 className="text-lg font-bold text-nb-on-surface mt-8 mb-3">{children}</h3>
        ),
        p: ({ children }) => (
          <p className="text-nb-body text-nb-on-surface-variant leading-relaxed mb-5">{children}</p>
        ),
        ul: ({ children }) => (
          <ul className="mb-6 ml-1 list-disc space-y-3 pl-5 marker:text-nb-primary">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-6 ml-1 list-decimal space-y-3 pl-5 marker:text-nb-primary">{children}</ol>
        ),
        li: ({ children }) => (
          <li className="text-nb-body text-nb-on-surface-variant leading-relaxed pl-1 [&>p]:mb-2 [&>p:last-child]:mb-0">
            {children}
          </li>
        ),
        a: ({ children, href }) => {
          const internal = typeof href === "string" && href.startsWith("/");
          if (internal) {
            return (
              <Link
                href={href}
                className="font-semibold text-nb-primary underline decoration-2 underline-offset-4 hover:opacity-85"
              >
                {children}
              </Link>
            );
          }
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-nb-primary underline decoration-2 underline-offset-4 hover:opacity-85"
            >
              {children}
            </a>
          );
        },
        strong: ({ children }) => (
          <strong className="font-bold text-nb-on-surface">{children}</strong>
        ),
        em: ({ children }) => <em className="italic text-nb-on-surface-variant">{children}</em>,
        hr: () => <hr className="my-10 border-nb-outline-variant/30" />,
        code: ({ children }) => (
          <code className="rounded-md border border-nb-outline-variant/30 bg-nb-surface-mid px-1.5 py-0.5 font-mono text-sm text-nb-primary">
            {children}
          </code>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

export function LegalDocumentPage({
  badge,
  badgeIcon,
  content,
  alternateHref,
  alternateLabel,
}: {
  badge: string;
  badgeIcon: ReactNode;
  content: string;
  alternateHref: "/privacy" | "/terms";
  alternateLabel: string;
}) {
  return (
    <div className="min-h-screen bg-nb-surface text-nb-on-surface">
      <header className="sticky top-0 z-10 border-b border-nb-outline-variant/30 bg-nb-surface/90 px-6 py-4 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-2 text-nb-body font-semibold text-nb-primary hover:opacity-85"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to ENGen</span>
          </Link>
          <div className="flex items-center gap-2 text-nb-caption text-nb-on-surface-variant">
            {badgeIcon}
            <span>{badge}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-10 sm:py-14">
        <article className="rounded-2xl border border-nb-outline-variant/25 bg-nb-surface-low/40 px-6 py-8 sm:px-10 sm:py-12">
          <LegalMarkdown content={content} />
        </article>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-nb-outline-variant/30 pt-6">
          <Link href={alternateHref}>
            <Button variant="secondary" size="sm">
              {alternateLabel}
            </Button>
          </Link>
          <Link href="/">
            <Button variant="primary" size="sm">
              Return to App
            </Button>
          </Link>
        </div>
      </main>
    </div>
  );
}
