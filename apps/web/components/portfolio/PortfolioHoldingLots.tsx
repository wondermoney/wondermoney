"use client";

import { tradeDisplayDate } from "@wondermoney/shared/trade-date";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { Amount } from "@/components/ui/Amount";
import { Badge } from "@/components/ui/badge";
import DataLoadError from "@/components/ui/DataLoadError";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import usePortfolioHoldingLots from "@/lib/api/portfolio/usePortfolioHoldingLots";
import { unitPriceDigits } from "@/lib/utils/unitPriceDigits";

const dateFormatOptions = {
  day: "numeric",
  month: "short",
  year: "numeric",
} as const;

interface PortfolioHoldingLotsProps {
  currency: string;
  financialAssetKey: number;
  portfolioId: string;
}

/**
 * The purchase lots behind a holding. Under FIFO each buy is its own row and a sale closes the
 * oldest ones; under average cost every open unit is one pooled position. The figures are the
 * same ones the holding row and realized gains read, so the three always agree.
 */
export function PortfolioHoldingLots({
  currency,
  financialAssetKey,
  portfolioId,
}: PortfolioHoldingLotsProps) {
  const t = useTranslations();
  const locale = useLocale();
  const query = usePortfolioHoldingLots(portfolioId, financialAssetKey);
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, dateFormatOptions),
    [locale],
  );
  const quantityFormatter = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }),
    [locale],
  );

  const data = query.data;
  const isAverage = data?.costBasisMethod === "AVERAGE";
  // The API states the lots' currency (the viewer's); older ones did not.
  const costCurrency = data?.currencyCode ?? currency;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Text as="h3" className="text-muted-foreground text-sm font-medium">
          {t("lots")}
        </Text>
        {data ? (
          <Text variant="smallText" className="text-muted-foreground">
            {isAverage ? t("lots-method-average") : t("lots-method-fifo")}
          </Text>
        ) : null}
      </div>

      {query.isLoading ? (
        <div className="flex h-[120px] items-center justify-center">
          <Spinner />
        </div>
      ) : query.isError || !data ? (
        <DataLoadError
          title={t("lots-unavailable")}
          description={t("server-error")}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="bg-muted/30 rounded-lg p-3">
              <dt className="text-muted-foreground text-xs font-medium">
                {t("lots-open-quantity")}
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums">
                {quantityFormatter.format(data.openQuantity)}
              </dd>
            </div>
            <div className="bg-muted/30 rounded-lg p-3">
              <dt className="text-muted-foreground text-xs font-medium">
                {t("lots-average-cost")}
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums">
                <Amount
                  value={data.averageUnitCost}
                  currency={costCurrency}
                  {...unitPriceDigits(data.averageUnitCost, costCurrency)}
                />
              </dd>
            </div>
            <div className="bg-muted/30 rounded-lg p-3">
              <dt className="text-muted-foreground text-xs font-medium">
                {t("lots-cost-basis")}
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums">
                <Amount value={data.openCostBasis} currency={costCurrency} />
              </dd>
            </div>
            <div className="bg-muted/30 rounded-lg p-3">
              <dt className="text-muted-foreground text-xs font-medium">
                {t("lots-realized-cost")}
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums">
                <Amount
                  value={data.realizedCostBasis}
                  currency={costCurrency}
                />
              </dd>
            </div>
          </dl>
          <UnconvertedAmountsNotice
            completeness={data.completeness}
            className="text-xs leading-5"
          />

          {data.lots.length === 0 ? (
            <div className="flex items-center justify-center rounded-lg border border-dashed p-6 text-center">
              <Text variant="smallText" className="text-muted-foreground">
                {t("lots-empty")}
              </Text>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground text-xs">
                    <th className="py-2 pr-4 text-left font-medium">
                      {t("lots-date")}
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">
                      {t("lots-quantity")}
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">
                      {t("lots-remaining")}
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">
                      {t("lots-unit-cost")}
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">
                      {t("lots-fees")}
                    </th>
                    <th className="py-2 text-right font-medium">
                      {t("lots-status")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.lots.map((lot) => (
                    <tr
                      key={`${lot.transactionKey ?? "pool"}:${lot.date}`}
                      className="border-border/70 border-t"
                    >
                      <td className="py-2.5 pr-4 font-mono tabular-nums">
                        {dateFormatter.format(tradeDisplayDate(lot.date))}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {quantityFormatter.format(lot.quantity)}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {quantityFormatter.format(lot.remainingQuantity)}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        <Amount
                          value={lot.unitCost}
                          currency={costCurrency}
                          {...unitPriceDigits(lot.unitCost, costCurrency)}
                        />
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        <Amount value={lot.fees} currency={costCurrency} />
                      </td>
                      <td className="py-2.5 text-right">
                        <Badge
                          variant={lot.status === "OPEN" ? "outline" : "muted"}
                        >
                          {lot.status === "OPEN"
                            ? t("lots-status-open")
                            : t("lots-status-closed")}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
