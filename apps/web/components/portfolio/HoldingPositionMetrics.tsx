"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { percentSignFor } from "@/components/ui/Marks";
import Text from "@/components/ui/Typography/Text";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import {
  type HoldingPositionSummary,
  isUnvaluedCertificate,
} from "@/lib/portfolio/holding-detail-summary";
import { useFormatQuantity } from "@/lib/privacy/useFormatQuantity";
import { cn } from "@/lib/utils";
import { unitPriceDigits } from "@/lib/utils/unitPriceDigits";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

export function HoldingPositionMetrics({
  summary,
}: {
  summary: HoldingPositionSummary;
}) {
  const t = useTranslations();
  const formatCurrency = useFormatCurrency();
  // Formatted in the reader's locale, not the runtime's.
  const locale = useLocale();
  const formatQuantity = useFormatQuantity();
  const { formatPercentPoint } = useMemo(() => {
    const percent = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    return {
      formatPercentPoint: (value: number) =>
        `${percent.format(value)}${percentSignFor(locale)}`,
    };
  }, [locale]);
  // Needs the active locale, so it lives inside the component.
  const formatMaybeCurrency = (value: number | null, currency: string) =>
    value === null ? "—" : formatCurrency(value, currency);
  const formatMaybePrice = (value: number | null, currency: string) =>
    value === null
      ? "—"
      : formatCurrency(value, currency, unitPriceDigits(value, currency));
  const isCash = summary.type.toLowerCase() === "cash";
  const isSavingsCertificate =
    summary.type.toLowerCase() === "savings certificate";

  // Savings Certificates, like Cash, have no market price by design — they're
  // valued by accrual (shown in the CertificadoAforroAccrualPanel rendered
  // right below this component), so a "Price: — / Market data unavailable"
  // tile here would directly contradict the real data shown underneath it.
  const items: Array<{ label: string; value: string; helper?: string | null }> =
    isCash || isSavingsCertificate
      ? [
          {
            label: t("current-value"),
            value: formatMaybeCurrency(summary.currentValue, summary.currency),
            helper:
              summary.currentValue === null
                ? t(
                    isUnvaluedCertificate(summary)
                      ? "portfolio-certificate-not-valued"
                      : "position-data-pending",
                  )
                : null,
          },
          {
            label: t("currency"),
            value: summary.currency,
          },
          {
            label: t("quantity"),
            value: formatQuantity(summary.quantity, {
              maximumFractionDigits: 6,
            }),
          },
          {
            label: t("portfolio-weight"),
            value:
              summary.portfolioWeight === null
                ? "—"
                : formatPercentPoint(summary.portfolioWeight),
          },
        ]
      : [
          {
            label: t("invested-amount"),
            value: formatMaybeCurrency(
              summary.investedAmount,
              summary.currency,
            ),
          },
          {
            label: t("average-cost"),
            value: formatMaybePrice(summary.averageCost, summary.currency),
          },
          {
            label: t("price"),
            value: formatMaybePrice(summary.currentPrice, summary.currency),
            helper:
              summary.currentPrice === null
                ? summary.symbolUnrecognised
                  ? t("holding-symbol-unrecognised")
                  : t("market-data-unavailable")
                : summary.priceStale
                  ? t("holding-price-stale")
                  : null,
          },
          {
            label: t("portfolio-weight"),
            value:
              summary.portfolioWeight === null
                ? "—"
                : formatPercentPoint(summary.portfolioWeight),
          },
        ];

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {items.map((item) => (
          // A tinted step, not a Card: this sits inside the holding dialog,
          // which is already the bordered, elevated surface (No-Nesting rule).
          <div
            key={item.label}
            className="bg-muted/30 space-y-1 rounded-lg p-4"
          >
            <Text variant="mutedText" className="text-xs">
              {item.label}
            </Text>
            <div
              className={cn(
                "font-mono text-lg font-semibold",
                item.value === "—" && "text-muted-foreground",
              )}
            >
              {item.value}
            </div>
            {item.helper ? (
              <Text variant="mutedText" className="text-xs">
                {item.helper}
              </Text>
            ) : null}
          </div>
        ))}
      </div>
      <UnconvertedAmountsNotice
        completeness={summary.costCompleteness}
        className="text-xs leading-5"
      />
    </div>
  );
}
