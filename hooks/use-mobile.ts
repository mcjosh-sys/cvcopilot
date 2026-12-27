import { useMediaQuery } from "./use-media-query";

const MOBILE_BREAKPOINT = 768;

/** Whether the viewport is narrower than `breakpoint` px. False on the server. */
export function useIsMobile({
  breakpoint = MOBILE_BREAKPOINT,
}: {
  breakpoint?: number;
} = {}) {
  return !!useMediaQuery(`(max-width: ${breakpoint - 1}px)`);
}
