import { formatFromNow } from "@/lib/relative-time";
import { useSyncExternalStore } from "react";

/** How often relative times refresh. They're shown to the minute. */
const TICK_MS = 30_000;

// One clock for every relative time on the page: a single timer, running
// only while something shows a time.
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((notify) => notify());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * "5 minutes ago" for a date, refreshed every 30 seconds. Empty while the
 * server renders and for an invalid date, so the server and browser clocks
 * never disagree during hydration.
 */
export function useFromNow(date: Date | string | number | null | undefined): string {
  const current = useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );
  if (current === null || date === null || date === undefined || date === "") return "";
  return formatFromNow(date, current);
}
