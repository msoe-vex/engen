/** Shared title/caption incomplete messages for resource node chrome. */
export function resourceMetaErrors(
  title: string | null | undefined,
  _caption: string | null | undefined,
  kind: "image" | "code block" | "equation" | "table"
): string[] {
  const errors: string[] = [];
  if (!String(title ?? "").trim()) errors.push(`Title is required for this ${kind}.`);
  // Captions / descriptions are optional (titles remain required).
  return errors;
}
