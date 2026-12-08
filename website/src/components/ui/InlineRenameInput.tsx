"use client";

import { useEffect, useRef, useState } from "react";

export function InlineRenameInput({
  initialValue,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  initialValue: string;
  ariaLabel: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const ref = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  function finish(next: string | null) {
    if (doneRef.current) return;
    doneRef.current = true;
    if (next === null) {
      onCancel();
      return;
    }
    const trimmed = next.trim();
    onCommit(trimmed || initialValue);
  }

  return (
    <input
      ref={ref}
      type="text"
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
      onBlur={() => finish(value)}
      className="min-w-0 flex-1 rounded border border-nb-primary/50 bg-nb-surface px-1 py-0 text-xs font-medium leading-none text-nb-on-surface outline-none ring-1 ring-nb-primary/30"
    />
  );
}

