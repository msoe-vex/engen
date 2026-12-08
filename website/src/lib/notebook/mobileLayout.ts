/**
 * Shared class contracts for notebook layouts at phone widths (~375–640px).
 * Keep chrome stacking vertical; toolbars pan horizontally; comments overlay.
 */

/** Main workspace under strip/banner — column so children stack, never sit side-by-side with chrome. */
export const NOTEBOOK_CONTENT_SHELL =
  "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden";

/** Format toolbar: scroll horizontally instead of widening the page. */
export const FORMAT_TOOLBAR_SCROLL_SHELL =
  "thin-scrollbar w-full min-w-0 shrink-0 overflow-x-auto bg-nb-surface-mid/40 touch-pan-x";

export const FORMAT_TOOLBAR_INNER = "flex min-w-max items-center gap-0.5 px-3 py-1.5 md:gap-1 md:px-4 md:py-1.5";

/** Entry list drawer on narrow when an entry is open. */
export const MOBILE_ENTRY_LIST_DRAWER =
  "absolute inset-0 z-30 flex md:hidden";

export const MOBILE_ENTRY_LIST_PANEL =
  "relative z-10 flex h-full w-[min(100%,20rem)] max-w-full flex-col bg-nb-surface-low shadow-nb-lg";

/** Keep a phase menu within the viewport even when its trigger is near an edge. */
export function phaseMenuBounds(rect: Pick<DOMRect, "left" | "bottom" | "width">, viewportWidth: number, viewportHeight: number) {
  const width = Math.min(Math.max(rect.width, 180), Math.max(0, viewportWidth - 16));
  const top = Math.max(8, Math.min(rect.bottom + 4, viewportHeight - 48));
  return { top, left: Math.max(8, Math.min(rect.left, viewportWidth - width - 8)), width, maxHeight: Math.max(0, viewportHeight - top - 8) };
}

/**
 * Comments aside: docked rail on desktop; overlay drawer on narrow so the editor
 * keeps a usable width (~375px).
 */
export function entryCommentsAsideClass(narrow: boolean): string {
  const base =
    "flex h-full shrink-0 flex-col border-l border-nb-outline-variant/30 bg-nb-surface";
  if (narrow) {
    return `${base} absolute inset-y-0 right-0 z-30 w-[min(100%,20rem)] max-w-full shadow-nb-lg`;
  }
  return `${base} relative w-72`;
}
