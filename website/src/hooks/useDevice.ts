import { useSyncExternalStore } from "react";

/** Tailwind `md` — phone / small tablet portrait. */
export const NARROW_VIEWPORT_MQ = "(max-width: 767px)";

function subscribeNarrowViewport(onChange: () => void) {
  const mq = window.matchMedia(NARROW_VIEWPORT_MQ);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True when viewport is below the `md` breakpoint (layout, not UA). */
export function useNarrowViewport(): boolean {
  return useSyncExternalStore(
    subscribeNarrowViewport,
    () => window.matchMedia(NARROW_VIEWPORT_MQ).matches,
    () => false
  );
}
