"use client";

import { buildSearchParams } from "@/lib/utils";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

export const useAppSearchParams = ({
  watchKeys: initialWatchKeys = [],
}: {
  watchKeys?: string[];
} = {}) => {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [watchKeys, setWatchKeys] = useState<string[]>(initialWatchKeys);

  const values = useMemo(() => {
    return Object.fromEntries(searchParams.entries());
  }, [searchParams]);

  const watchValues = useMemo(() => {
    const nextValues = watchKeys.reduce(
      (acc: Record<string, string | null>, key: string) => {
        acc[key] = values[key] ?? null;
        return acc;
      },
      {} as Record<string, string | null>,
    );
    return nextValues;
  }, [values, watchKeys]);

  // The same object until a watched value changes.
  const watchKey = JSON.stringify(watchValues);
  const stableWatchValues = useMemo(
    () => JSON.parse(watchKey) as Record<string, string | null>,
    [watchKey],
  );

  const watch = useCallback(
    (keys: string | string[], { replace = false } = {}) => {
      const nextKeys = Array.isArray(keys) ? keys : [keys];
      setWatchKeys((prev: string[]) =>
        replace ? nextKeys : [...new Set([...prev, ...nextKeys])],
      );
    },
    [],
  );

  const unwatch = useCallback((keys: string | string[]) => {
    const removeKeys = Array.isArray(keys) ? keys : [keys];
    setWatchKeys((prev: string[]) =>
      prev.filter((key) => !removeKeys.includes(key)),
    );
  }, []);

  const setValues = useCallback(
    (newValues: Record<string, any>, { replace = false } = {}) => {
      // Merged into the address as it is now, not as this render saw it: an
      // effect running with an older render's values would bring back
      // parameters removed since.
      const current = Object.fromEntries(new URLSearchParams(window.location.search));
      const next = replace ? newValues : { ...current, ...newValues };

      const cleaned = Object.fromEntries(
        Object.entries(next).filter(
          ([_, value]) => value !== undefined && value !== null && value !== "",
        ),
      );

      const search = buildSearchParams(cleaned);
      const url = search ? `?${search}` : window.location.pathname;

      const currentSearch = window.location.search.replace(/^\?/, "");
      if (search === currentSearch) return;

      if (replace) {
        router.replace(url, { scroll: false });
      } else {
        router.push(url, { scroll: false });
      }
    },
    [router],
  );

  return {
    values,
    watch,
    unwatch,
    watchString: buildSearchParams(stableWatchValues),
    watchValues: stableWatchValues,
    setValues,
  };
};
