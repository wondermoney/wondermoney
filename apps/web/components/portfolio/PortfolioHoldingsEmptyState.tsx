"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { WritersOnly } from "@/components/household/WritersOnly";
import { PreviewCard, PreviewTable } from "@/components/preview/PreviewCard";
import { Button } from "@/components/ui/button";
import { PercentSign } from "@/components/ui/Marks";
import { TableCell } from "@/components/ui/Table/Cell";
import { TableHead } from "@/components/ui/Table/Head";
import { TableRow } from "@/components/ui/Table/Row";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";

interface PortfolioHoldingsEmptyStateProps {
  onCreatePortfolio: () => void;
}

type AssetTypeKey = "Stock" | "ETF";

const sampleHoldings: {
  type: AssetTypeKey;
  typeBadgeClass: string;
  ticker: string;
  allocation: number;
  qty: number;
  currentValue: number;
  color: string;
}[] = [
  {
    type: "Stock",
    typeBadgeClass: "border-warning-text/30 text-warning-text",
    ticker: "AAPL",
    allocation: 35,
    qty: 10,
    currentValue: 1895,
    color: "var(--chart-1)",
  },
  {
    type: "Stock",
    typeBadgeClass: "border-warning-text/30 text-warning-text",
    ticker: "MSFT",
    allocation: 28,
    qty: 8,
    currentValue: 3298.4,
    color: "var(--chart-2)",
  },
  {
    type: "ETF",
    typeBadgeClass: "border-success-text/30 text-success-text",
    ticker: "VWCE",
    allocation: 22,
    qty: 15,
    currentValue: 1684.5,
    color: "var(--chart-3)",
  },
  {
    type: "Stock",
    typeBadgeClass: "border-warning-text/30 text-warning-text",
    ticker: "TSLA",
    allocation: 15,
    qty: 5,
    currentValue: 1229,
    color: "var(--chart-4)",
  },
];

const PortfolioHoldingsEmptyState: React.FC<
  PortfolioHoldingsEmptyStateProps
> = ({ onCreatePortfolio }) => {
  const t = useTranslations();
  const formatSample = useSampleMoney();

  return (
    <div className="flex flex-col gap-6">
      {/* The page above it carries the title. */}
      <p className="text-muted-foreground text-sm">
        {t("portfolio-holdings-empty-description")}
      </p>

      {/* CTA */}
      <div>
        <WritersOnly>
          <Button className="max-sm:min-h-11" onClick={onCreatePortfolio}>
            <Plus className="size-4" />
            {t("add-transaction")}
          </Button>
        </WritersOnly>
      </div>

      {/* Preview */}
      <PreviewCard title={t("holdings")}>
        <PreviewTable>
          <thead>
            <TableRow>
              <TableHead scope="col">{t("type")}</TableHead>
              <TableHead scope="col">{t("portfolio-overview.asset")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("weight")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("quantity")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("value")}
              </TableHead>
            </TableRow>
          </thead>
          <tbody>
            {sampleHoldings.map((holding) => (
              <TableRow key={holding.ticker} className="last:border-0">
                <TableCell mobileLabel={t("type")}>
                  <span
                    className={`inline-block rounded-sm border px-2 py-1 text-xs font-medium ${holding.typeBadgeClass}`}
                  >
                    {t(holding.type)}
                  </span>
                </TableCell>
                <TableCell
                  mobileLabel={t("portfolio-overview.asset")}
                  className="font-mono text-xs font-medium"
                >
                  {holding.ticker}
                </TableCell>
                <TableCell
                  mobileLabel={t("weight")}
                  className="text-muted-foreground text-right font-mono text-xs font-medium"
                >
                  <div className="flex items-center gap-2 sm:justify-end">
                    <div className="bg-muted h-1.5 w-12 overflow-hidden rounded-full">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${holding.allocation}%`,
                          backgroundColor: holding.color,
                        }}
                      />
                    </div>
                    <span>
                      {holding.allocation}
                      <PercentSign />
                    </span>
                  </div>
                </TableCell>
                <TableCell
                  mobileLabel={t("quantity")}
                  className="text-muted-foreground text-right font-mono text-xs"
                >
                  {holding.qty}
                </TableCell>
                <TableCell
                  mobileLabel={t("value")}
                  className="text-right font-mono text-xs font-medium"
                >
                  {formatSample(holding.currentValue)}
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </PreviewTable>
      </PreviewCard>
    </div>
  );
};

export default PortfolioHoldingsEmptyState;
