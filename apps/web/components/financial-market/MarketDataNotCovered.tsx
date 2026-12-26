"use client";

import { useTranslations } from "next-intl";

import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { Text } from "@/components/ui/Typography";

// Keep the panel title when the server has no provider for this section.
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
