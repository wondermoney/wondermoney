"use client";

import { useTranslations } from "next-intl";
import React from "react";

import { Text } from "@/components/ui/Typography";

interface PortfolioAllocationGuidanceProps {
  guidanceText: string | null | undefined;
}

const PortfolioAllocationGuidance: React.FC<
  PortfolioAllocationGuidanceProps
> = ({ guidanceText }) => {
  const t = useTranslations();

  if (!guidanceText) {
    return null;
  }

  return (
    <section className="border-border flex flex-col gap-1 border-t pt-6 sm:pt-8">
      <Text className="text-sm">{guidanceText}</Text>
      <Text className="text-muted-foreground text-xs">
        {t("portfolio-allocation-guidance-disclaimer")}
      </Text>
    </section>
  );
};

export default PortfolioAllocationGuidance;
