"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const getTheme = () =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

/** The theme on <html> ("dark" class or not), following changes. Light on the server. */
export function useHtmlTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribe, getTheme, () => "light");
}
