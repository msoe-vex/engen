export type TrashType = "entry" | "rubric" | "grade" | "publication" | "contributor" | "phase";
export type TrashFilter = { type: "all" | TrashType; name: string; from: string; to: string };

export function matchesTrashFilter(type: TrashType, name: string, deletedAt: string | null | undefined, filter: TrashFilter): boolean {
  const day = deletedAt?.slice(0, 10) ?? "";
  return (filter.type === "all" || filter.type === type)
    && name.toLocaleLowerCase().includes(filter.name.trim().toLocaleLowerCase())
    && (!filter.from || (Boolean(day) && day >= filter.from))
    && (!filter.to || (Boolean(day) && day <= filter.to));
}
