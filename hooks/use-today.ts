import { localDay } from "@/features/applications/deadline";
import { useSyncExternalStore } from "react";

/** Checked once a minute, so a page left open past midnight moves on. */
const TICK_MS = 60_000;

let today = "";
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    today = localDay();
    timer = setInterval(() => {
      const next = localDay();
      if (next === today) return;
      today = next;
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

function snapshot() {
  if (!today) today = localDay();
  return today;
}

/**
 * The viewer's date as "YYYY-MM-DD". Null while the server renders, which
 * doesn't know the viewer's time zone, so hydration never disagrees.
 */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
