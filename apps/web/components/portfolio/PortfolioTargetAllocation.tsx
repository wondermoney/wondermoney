"use client";

import {
  type AllocationDriftStatus,
  allocationDriftStatus,
} from "@wondermoney/shared/portfolio-figures";
import { useTranslations } from "next-intl";
import React from "react";

import type { AssetClassDrift } from "@/lib/api/portfolio/usePortfolioAllocation";
import { useAssetClassName } from "@/lib/portfolio/useAssetClassName";
import { cn } from "@/lib/utils";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

interface PortfolioTargetAllocationProps {
  driftRows: AssetClassDrift[] | undefined;
}

const driftTone: Record<AllocationDriftStatus, string> = {
  near: "text-warning-text",
  "on-target": "text-success-text",
  overweight: "text-destructive-text",
  underweight: "text-destructive-text",
};

/** The words beside a drift; one near its target has none. */
const driftLabelKey = {
  near: null,
  "on-target": "on-target",
  overweight: "allocation-overweight",
  underweight: "allocation-underweight",
} as const satisfies Record<AllocationDriftStatus, string | null>;

const PortfolioTargetAllocation: React.FC<PortfolioTargetAllocationProps> = ({
  driftRows,
}) => {
  const t = useTranslations();
  const assetClassName = useAssetClassName();
  const formatPercentage = useFormatPercentage();

  if (!driftRows?.length) {
    return null;
  }

  return (
    <section className="border-border border-t pt-6 sm:pt-8">
      <div className="flex flex-col gap-3">
        {/* Header row */}
        <div className="text-muted-foreground grid grid-cols-[3fr_2fr_2fr_4fr] gap-2 text-sm sm:grid-cols-4 font-medium">
          <span>{t("allocation-asset-class")}</span>
          <span className="text-right">{t("current")}</span>
          <span className="text-right">{t("target")}</span>
          <span className="text-right">{t("drift")}</span>
        </div>
        {/* Data rows */}
        {driftRows.map((row) => {
          const status = allocationDriftStatus(row.driftPts);
          const labelKey = driftLabelKey[status];
          return (
            <div
              key={row.assetClass}
              className="grid grid-cols-[3fr_2fr_2fr_4fr] gap-2 text-sm sm:grid-cols-4"
            >
              <span className="font-medium">
                {assetClassName(row.assetClass)}
              </span>
              <span className="text-right">
                {formatPercentage(row.currentPct / 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
              </span>
              <span className="text-right">
                {formatPercentage(row.targetPct / 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
              </span>
              <span
                className={cn("text-right font-medium", driftTone[status])}
              >
                {formatPercentage(row.driftPts / 100, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                  signDisplay: "exceptZero",
                })}
                {labelKey ? ` (${t(labelKey)})` : ""}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default PortfolioTargetAllocation;
