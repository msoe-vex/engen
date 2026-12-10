/** Calendar groups preserve the supplied same-day order, with undated entries last. */
export function calendarListDates(groups: Record<string, string[]>, undated: string, selectedDate?: string | null): string[] {
  const dates = Object.keys(groups).filter((date) => date !== undated && (groups[date].length > 0 || date === selectedDate)).sort().reverse();
  if (groups[undated]?.length) dates.push(undated);
  return dates;
}

/** Return distinct configured phases in entry order for a compact month overview. */
export function calendarPhaseIndicators(ids: string[], cards: Record<string, { phaseId?: string; color?: string }>) {
  const phases = new Map<string, string>();
  for (const id of ids) {
    const { phaseId, color } = cards[id] || {};
    if (phaseId && color && !phases.has(phaseId)) phases.set(phaseId, color);
  }
  const colors = [...phases.values()];
  return { colors: colors.slice(0, 3), overflow: Math.max(0, colors.length - 3) };
}

/** Keep the calendar hidden until navigation, and restore it if creation fails. */
export async function createCalendarEntry(
  state: { current: boolean },
  setCreating: (creating: boolean) => void,
  create: () => Promise<string>,
  open: (id: string) => void,
  onError: () => void,
) {
  if (state.current) return;
  state.current = true;
  setCreating(true);
  try {
    open(await create());
  } catch {
    state.current = false;
    setCreating(false);
    onError();
  }
}

/** Drop index is measured against other rows, excluding the dragged row. */
export function calendarInsertionIndex(midpoints: number[], y: number | null): number {
  if (y == null) return midpoints.length;
  const index = midpoints.findIndex((midpoint) => y < midpoint);
  return index < 0 ? midpoints.length : index;
}
