import type { SpendingVsNormalTone } from "@wondermoney/shared/report-transactions";

import type { SpendingVsNormalRow } from "@/lib/api/reports/types";

/**
 * The diverging scale a spending-vs-normal tile is coloured on, shared with the mobile app.
 *
 * `none` is a category with no usable baseline: it is neutral by definition, never "above
 * normal". `near` is within ±15% of normal, the band an ordinary month sits in.
 */
export { spendingVsNormalTone } from "@wondermoney/shared/report-transactions";

/**
 * The tile fill: a tint, so a month above normal is not a wall of red. The label on it is the
 * page's own text colour, and the change is written on the tile with its sign.
 */
export function spendingVsNormalFill(tone: SpendingVsNormalTone): string {
  switch (tone) {
    case "below":
      return "color-mix(in oklab, var(--success) 22%, var(--background))";
    case "above":
      return "color-mix(in oklab, var(--warning) 28%, var(--background))";
    case "wellAbove":
      return "color-mix(in oklab, var(--destructive) 22%, var(--background))";
    case "near":
    case "none":
      return "var(--muted)";
  }
}

/** The change from normal as a percentage (1.5 → 50); null without a baseline. */
export function spendingVsNormalChange(row: SpendingVsNormalRow): number | null {
  return row.ratio === null ? null : (row.ratio - 1) * 100;
}
