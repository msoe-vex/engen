import React from "react";
import { cn } from "./cn";

export interface DataTableColumn<T> {
  key: string;
  header: React.ReactNode;
  className?: string;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: React.ReactNode;
  className?: string;
}

/**
 * Standard horizontal-scrolling data table using canonical nb-* tokens.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
  className,
}: DataTableProps<T>) {
  if (rows.length === 0 && empty) {
    return <>{empty}</>;
  }

  return (
    <div
      className={cn(
        "w-full min-w-0 overflow-x-auto rounded-nb-xl border border-nb-outline-variant/30 bg-nb-surface",
        className
      )}
    >
      <table className="w-full text-left text-nb-body">
        <thead className="border-b border-nb-outline-variant/25 bg-nb-surface-container-low/60 text-nb-label font-semibold text-nb-on-surface-variant">
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={cn("px-4 py-2.5 whitespace-nowrap", col.className)}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-nb-outline-variant/20">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="hover:bg-nb-surface-container-low/40">
              {columns.map((col) => (
                <td key={col.key} className={cn("px-4 py-2.5 align-middle", col.className)}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
