"use client";

import { History } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * Beside a holding's price when it is the last one stored, because the
 * market-data provider no longer knows the symbol (`priceStale`). A small
 * glyph in the quiet warning ink; the sentence is its hover title and what a
 * screen reader announces.
 */
export function StalePriceMarker() {
  const t = useTranslations();
  const description = t("holding-price-stale");
  return (
    <span
      title={description}
      className="text-warning-text inline-flex shrink-0 items-center"
    >
      <History aria-hidden="true" className="size-3.5" />
      <span className="sr-only">{description}</span>
    </span>
  );
}
