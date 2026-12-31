"use client";

import { allocationGuidance } from "@wondermoney/shared/portfolio-figures";
import { useTranslations } from "next-intl";
import React from "react";

import { Text } from "@/components/ui/Typography";
import type { AssetClassDrift } from "@/lib/api/portfolio/usePortfolioAllocation";
import { useAssetClassName } from "@/lib/portfolio/useAssetClassName";

interface PortfolioAllocationGuidanceProps {
  driftRows: AssetClassDrift[] | undefined;
}

/** What would narrow the drift, stated as a fact. The API's own sentence is in English only. */
const PortfolioAllocationGuidance: React.FC<
  PortfolioAllocationGuidanceProps
> = ({ driftRows }) => {
  const t = useTranslations();
  const assetClassName = useAssetClassName();
  const guidance = allocationGuidance(driftRows ?? []);

  if (!guidance) {
    return null;
  }

  return (
    <section className="border-border flex flex-col gap-1 border-t pt-6 sm:pt-8">
      <Text className="text-sm">
        {guidance.kind === "one"
          ? t("portfolio-allocation-guidance.one", {
              first: assetClassName(guidance.assetClass),
            })
          : guidance.kind === "two"
            ? t("portfolio-allocation-guidance.two", {
                first: assetClassName(guidance.first),
                second: assetClassName(guidance.second),
              })
            : t("portfolio-allocation-guidance.several")}
      </Text>
      <Text className="text-muted-foreground text-xs">
        {t("portfolio-allocation-guidance-disclaimer")}
      </Text>
    </section>
  );
};

export default PortfolioAllocationGuidance;
