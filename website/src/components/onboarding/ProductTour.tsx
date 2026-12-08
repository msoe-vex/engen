"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import {
  ONBOARDING_REPLAY_EVENT,
  isOnboardingDone,
  markOnboardingComplete,
  markOnboardingDismissed,
} from "@/lib/workspace/onboarding";

type Step = {
  id: string;
  title: string;
  body: string;
  /** Optional `data-tour` attribute value to spotlight & anchor to. */
  target?: string;
  /** Optional navigation hint when advancing. */
  href?: string;
};

const NOTEBOOK_STEPS: Step[] = [
  {
    id: "entry",
    title: "Write entries",
    body: "Use + New in the explorer for a blank entry, a blank template, or an entry from a template.",
    target: "new-entry",
  },
  {
    id: "editor",
    title: "Editor basics",
    body: "Set title, date, authors, and design phase. Switch Editor / Split / LaTeX on desktop.",
    target: "editor-mode",
  },
  {
    id: "compile",
    title: "Compile to PDF",
    body: "Open Compile to run a server XeLaTeX job.",
    target: "nav-compile",
  },
  {
    id: "share",
    title: "Share & access",
    body: "Share notebooks with people or teams, or publish a public PDF link from Compile.",
    target: "nav-share",
  },
];

type Rect = { top: number; left: number; width: number; height: number };

export function ProductTour({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const inNotebook = pathname.includes("/notebook/");
  const steps = NOTEBOOK_STEPS;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const maybeOpen = () => {
      if (inNotebook && !isOnboardingDone()) {
        setStep(0);
        setOpen(true);
      }
    };
    const t = window.setTimeout(maybeOpen, 600);
    const onReplay = () => {
      setStep(0);
      setOpen(true);
    };
    window.addEventListener(ONBOARDING_REPLAY_EVENT, onReplay);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(ONBOARDING_REPLAY_EVENT, onReplay);
    };
  }, [enabled, inNotebook]);

  const current = steps[step] ?? steps[0];
  const isLast = step >= steps.length - 1;

  useEffect(() => {
    if (!enabled || !open) {
      setTargetRect(null);
      return;
    }
    const measure = () => {
      if (!current.target) {
        setTargetRect(null);
        return;
      }
      const el = document.querySelector(`[data-tour="${current.target}"]`);
      if (!el) {
        setTargetRect(null);
        return;
      }
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        setTargetRect(null);
        return;
      }
      setTargetRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };

    measure();
    const raf = window.requestAnimationFrame(measure);
    const observer = new MutationObserver(measure);
    observer.observe(document.body, { childList: true, subtree: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        markOnboardingDismissed();
        setOpen(false);
      }
    };
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled, open, current.target]);

  // Advance automatically when the user clicks the spotlighted target element
  useEffect(() => {
    if (!enabled || !open || !current.target) return;
    const el = document.querySelector(`[data-tour="${current.target}"]`);
    if (!el) return;
    const onTargetClick = () => {
      if (isLast) {
        markOnboardingComplete();
        setOpen(false);
      } else {
        setStep((s) => s + 1);
      }
    };
    el.addEventListener("click", onTargetClick, { once: true });
    return () => el.removeEventListener("click", onTargetClick);
  }, [enabled, open, current.target, isLast]);

  if (!enabled || !open) return null;

  function close(dismiss: boolean) {
    if (dismiss) {
      markOnboardingDismissed();
    }
    setOpen(false);
  }

  function finish() {
    markOnboardingComplete();
    setOpen(false);
  }

  function next() {
    const href = current.href;
    if (href) {
      try {
        router.push(href);
      } catch {
        /* navigation best-effort */
      }
    }
    if (isLast) {
      finish();
      return;
    }
    setStep((s) => s + 1);
  }

  const cardWidth = 360;
  const pad = 12;
  let cardStyle: React.CSSProperties | undefined;
  if (targetRect && typeof window !== "undefined") {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const placeBelow = targetRect.top + targetRect.height + 220 < vh;
    const top = placeBelow
      ? Math.min(vh - 200, targetRect.top + targetRect.height + pad)
      : Math.max(pad, targetRect.top - 200);
    const left = Math.max(
      pad,
      Math.min(vw - cardWidth - pad, targetRect.left + targetRect.width / 2 - cardWidth / 2)
    );
    cardStyle = { top, left, width: Math.min(cardWidth, vw - pad * 2) };
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label={`${current.title} (${step + 1}/${steps.length})`}
    >
      {targetRect ? (
        <div
          className="pointer-events-none fixed rounded-md ring-2 ring-nb-primary transition-all duration-150"
          style={{
            top: targetRect.top - 4,
            left: targetRect.left - 4,
            width: targetRect.width + 8,
            height: targetRect.height + 8,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.52)",
          }}
        />
      ) : (
        <div className="pointer-events-auto fixed inset-0 bg-black/50" onClick={() => close(true)} />
      )}

      <div
        className={`pointer-events-auto fixed rounded-lg border border-nb-outline bg-nb-surface p-4 shadow-xl ${
          cardStyle ? "" : "left-1/2 top-1/2 w-[min(360px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2"
        }`}
        style={cardStyle}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-nb-on-surface">{current.title}</h3>
          <span className="text-xs text-nb-on-surface-variant">
            {step + 1}/{steps.length}
          </span>
        </div>
        <p className="mb-4 text-sm leading-relaxed text-nb-on-surface-variant">{current.body}</p>
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => close(true)}>
            Skip
          </Button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))}>
                Back
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={next}>
              {isLast ? "Done" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
