"use client";

import { upcomingDividends as stillToCome } from "@wondermoney/shared/portfolio-figures";
import { useTranslations } from "next-intl";
import React, { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import { RowsSkeleton } from "@/components/ui/RuledSection";
import { useDividendsAvailable } from "@/lib/api/instance/useInstance";
import usePortfolioCalendar from "@/lib/api/portfolio/usePortfolioCalendar";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

import { FinancialAssetLogo } from "../FinancialAssetLogo";

interface PortfolioCalendarProps {
  holdings?: PortfolioHolding[];
  /**
   * The overview's member filter (`lib/household/member-attribution.ts`):
   * the dividends of the holdings those members own. Absent for everyone.
   */
  memberKeys?: string[];
}

const PortfolioCalendar: React.FC<PortfolioCalendarProps> = ({
  holdings,
  memberKeys,
}) => {
  const t = useTranslations();
  const dividendsAvailable = useDividendsAvailable();
  const { data, isError, isFetching, isLoading, refetch } = usePortfolioCalendar(
    undefined,
    memberKeys,
  );
  const dividends = data?.dividends;

  const logoMap = useMemo(() => {
    if (!holdings) return new Map<string, string>();
    return new Map(
      holdings
        .filter((h) => h.financialAssetLogoUrl)
        .map((h) => [h.financialAssetSymbol, h.financialAssetLogoUrl!]),
    );
  }, [holdings]);

  const upcomingDividends = useMemo(
    () => stillToCome(dividends ?? []),
    [dividends],
  );

  if (!dividendsAvailable) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("portfolio-overview.dividends-unavailable")}
      </p>
    );
  }

  if (isLoading) return <RowsSkeleton rows={2} />;

  if (isError && !data) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-muted-foreground text-sm">
          {t("error-loading-data")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={isFetching}
          onClick={() => void refetch()}
        >
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (upcomingDividends.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("portfolio-overview.nothing-upcoming")}
      </p>
    );
  }

  return (
    <ul className="divide-border divide-y">
      {upcomingDividends.map((event, index) => (
        <li
          key={`${event.symbol}-${event.date}-${index}`}
          className="flex items-center gap-3 py-3 first:pt-0"
        >
          <DateBlock date={transactionDisplayDate(event.date)} />
          <FinancialAssetLogo
            symbol={event.symbol}
            logoUrl={logoMap.get(event.symbol)}
          />
          <span className="min-w-0">
            <span className="text-foreground block text-sm font-medium">
              {event.symbol}
            </span>
            <span className="text-muted-foreground block text-xs">
              {t("portfolio-overview.dividend")}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
};

export default PortfolioCalendar;
