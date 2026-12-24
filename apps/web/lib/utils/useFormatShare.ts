"use client";

import { useCallback } from "react";

import { useFormatPercentage } from "./useFormatPercentage";

/**
 * A share from `shareOf` (`budget.ts`) in the reader's locale, or the em-dash
 * every absent figure shows when there was nothing to be a share of.
 */
export function useFormatShare() {
  const formatPercentage = useFormatPercentage();
  return useCallback(
    (share: number | null, options?: Intl.NumberFormatOptions) =>
      share === null ? "—" : formatPercentage(share, options),
    [formatPercentage],
  );
}
