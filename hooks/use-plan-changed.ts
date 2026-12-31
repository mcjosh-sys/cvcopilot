"use client";

import { PLAN_CHANGED_EVENT } from "@/lib/plans";
import { useEffect, useEffectEvent } from "react";

/**
 * Runs `onChange` when the plan changes in this tab, such as a trial started
 * from an upgrade prompt, so state loaded once on mount catches up without a
 * reload. router.refresh() alone doesn't reset client state.
 */
export function usePlanChanged(onChange: () => void) {
  const handle = useEffectEvent(onChange);
  useEffect(() => {
    const listener = () => handle();
    window.addEventListener(PLAN_CHANGED_EVENT, listener);
    return () => window.removeEventListener(PLAN_CHANGED_EVENT, listener);
  }, []);
}
