import { useSyncExternalStore } from "react";
import { lisbonMonth } from "./lisbonMonth";

const noSubscription = () => () => {};

/**
 * The month of the visit in Lisbon, "YYYY-MM". The prerendered page can't know it, so it renders
 * with `prerendered` and the browser fills in the month.
 */
export function useLisbonMonth<T extends string | null>(prerendered: T): string | T {
  return useSyncExternalStore<string | T>(noSubscription, () => lisbonMonth(new Date()), () => prerendered);
}
