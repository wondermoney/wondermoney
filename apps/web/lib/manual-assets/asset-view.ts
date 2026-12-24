import type { ManualAsset } from "@/lib/api/manual-asset/types";

/** A calendar day (`YYYY-MM-DD`) as a local date, so it never shifts a day in a negative-offset zone. */
export function calendarDay(iso: string): Date {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** A local date as the `YYYY-MM-DD` the API expects. */
export function dayString(date: Date | undefined): string {
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Assets that count today first, by name; archived ones apart. */
export function splitAssets<T extends Pick<ManualAsset, "archived" | "name">>(
  assets: T[],
): { active: T[]; archived: T[] } {
  const byName = (a: T, b: T) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return {
    active: assets.filter((asset) => !asset.archived).sort(byName),
    archived: assets.filter((asset) => asset.archived).sort(byName),
  };
}

/** What the assets that count are worth per kind, in the reader's currency, largest first. */
export function valueByKind(
  assets: Pick<ManualAsset, "kind" | "valueInUserCurrency">[],
): { kind: ManualAsset["kind"]; value: number }[] {
  const totals = new Map<ManualAsset["kind"], number>();
  for (const { kind, valueInUserCurrency } of assets) {
    // No rate, no value: it is out of the page's total too.
    if (valueInUserCurrency === null) continue;
    totals.set(kind, (totals.get(kind) ?? 0) + valueInUserCurrency);
  }
  return [...totals]
    .map(([kind, value]) => ({ kind, value }))
    .sort((a, b) => b.value - a.value);
}

/**
 * How far today's value is from the purchase price, in the asset's currency.
 * Null without both figures; `percent` is null for a purchase price of zero.
 */
export function changeSincePurchase(
  asset: Pick<ManualAsset, "purchasePrice" | "value">,
): { amount: number; percent: number | null } | null {
  if (asset.value === null || asset.purchasePrice === null) return null;
  const amount = asset.value - asset.purchasePrice;
  return {
    amount,
    percent: asset.purchasePrice === 0 ? null : amount / asset.purchasePrice,
  };
}

/** Today's value comes from the growth rule, not straight from a valuation. */
export function isEstimated(
  asset: Pick<ManualAsset, "growthRule" | "lastValuation" | "value">,
): boolean {
  return (
    asset.growthRule !== null &&
    asset.value !== null &&
    asset.lastValuation !== null &&
    asset.value !== asset.lastValuation.value
  );
}

export interface ValuePoint {
  date: string;
  value: number;
}
