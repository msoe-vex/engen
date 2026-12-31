"use client";

export function SidebarTabs<T extends string>({ tabs, value, onChange }: {
  tabs: ReadonlyArray<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex w-full min-w-0 items-stretch gap-0.5 rounded-nb-lg bg-nb-surface/60 p-0.5 ring-1 ring-nb-outline-variant/30">
      {tabs.map((tab) => {
        const active = value === tab.id;
        return (
          <button key={tab.id} type="button" aria-pressed={active} onClick={() => onChange(tab.id)}
            className={`flex min-w-0 flex-auto flex-wrap items-center justify-center gap-x-1 rounded-md py-1 text-[11px] font-semibold transition-colors ${active ? "bg-nb-surface text-nb-primary shadow-xs ring-1 ring-nb-outline-variant/30" : "text-nb-on-surface-variant hover:text-nb-on-surface"}`}>
            <span className="truncate">{tab.label}</span>
            {typeof tab.count === "number" && tab.count > 0 && <span className={`rounded-full px-1 text-[9px] font-bold leading-tight ${active ? "bg-nb-primary/10 text-nb-primary" : "bg-nb-outline-variant/30 text-nb-on-surface-variant"}`}>{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
