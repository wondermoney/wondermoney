"use client";

import { useTranslations } from "next-intl";

import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { Text } from "@/components/ui/Typography";

/**
 * Fundamentals, financials, earnings and news are gated behind a higher tier of
 * the market-data plan, so the API answers 404 for them by design —
 * permanently, not transiently. Three identical dashed boxes reading "Market
 * data unavailable" would make that look like an outage on a page whose chart
 * and profile are working fine.
 *
 * Like the quote-unavailable state this is ordinary content, not an incident:
 * no alert role, no spinner, no retry, no semantic colour. The panel keeps its
 * title so the reader can tell which capability is missing, and says why.
 */
export function MarketDataNotCovered({
  title,
  className,
}: {
  title: string;
  className?: string;
}) {
  const t = useTranslations();

  return (
    <MarketPanel title={title} className={className}>
      <div>
        <Text variant="smallText" className="text-muted-foreground text-pretty">
          {t("market-data-not-covered")}
        </Text>
      </div>
    </MarketPanel>
  );
}
