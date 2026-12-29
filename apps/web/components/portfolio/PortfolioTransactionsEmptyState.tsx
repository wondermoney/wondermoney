"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { PreviewCard, PreviewTable } from "@/components/preview/PreviewCard";
import { Button } from "@/components/ui/button";
import { TableCell } from "@/components/ui/Table/Cell";
import { TableHead } from "@/components/ui/Table/Head";
import { TableRow } from "@/components/ui/Table/Row";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";
import { cn } from "@/lib/utils";

interface PortfolioTransactionsEmptyStateProps {
  onAddTransaction: () => void;
  noPortfolios?: boolean;
}

const sampleTransactions = [
  {
    date: "Feb 14, 2026",
    type: "Buy",
    ticker: "AAPL",
    qty: 10,
    unitPrice: 185.2,
    total: 1852,
  },
  {
    date: "Feb 10, 2026",
    type: "Buy",
    ticker: "VWCE",
    qty: 15,
    unitPrice: 109.4,
    total: 1641,
  },
  {
    date: "Feb 05, 2026",
    type: "Buy",
    ticker: "MSFT",
    qty: 5,
    unitPrice: 392.1,
    total: 1960.5,
  },
  {
    date: "Jan 28, 2026",
    type: "Sell",
    ticker: "TSLA",
    qty: 3,
    unitPrice: 270,
    total: 810,
  },
];

const typeBadge: Record<string, string> = {
  Buy: "bg-muted text-muted-foreground border-border",
  Sell: "bg-muted text-muted-foreground border-border",
  Dividend: "bg-muted text-muted-foreground border-border",
};

const PortfolioTransactionsEmptyState: React.FC<
  PortfolioTransactionsEmptyStateProps
> = ({ onAddTransaction, noPortfolios = false }) => {
  const t = useTranslations();
  const formatSample = useSampleMoney();

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-foreground text-xl font-semibold tracking-tight">
            {t("transactions")}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {noPortfolios
              ? t("portfolio-transactions-no-portfolio-description")
              : t("portfolio-transactions-empty-description")}
          </p>
        </div>
      </div>

      {/* CTA */}
      <div>
        <Button className="max-sm:min-h-11" onClick={onAddTransaction}>
          <Plus className="size-4" />
          {noPortfolios
            ? t("portfolio-empty-create-first")
            : t("portfolio-transactions-empty-add-first")}
        </Button>
      </div>

      {/* Preview */}
      <PreviewCard
        title={
          <div className="space-y-1">
            <p>{t("portfolio-transactions-empty-preview-title")}</p>
            <p className="text-muted-foreground font-normal">
              {t("portfolio-transactions-empty-preview-description")}
            </p>
          </div>
        }
      >
        <PreviewTable>
          <thead>
            <TableRow>
              <TableHead scope="col">{t("date")}</TableHead>
              <TableHead scope="col">{t("type")}</TableHead>
              <TableHead scope="col">{t("ticker")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("quantity")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("unit-price")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("total")}
              </TableHead>
            </TableRow>
          </thead>
          <tbody>
            {sampleTransactions.map((tx, i) => (
              <TableRow key={i} className="last:border-0">
                <TableCell
                  mobileLabel={t("date")}
                  className="text-muted-foreground text-xs"
                >
                  {tx.date}
                </TableCell>
                <TableCell mobileLabel={t("type")}>
                  <span
                    className={cn(
                      "inline-block rounded-sm border px-2 py-1 text-xs font-medium",
                      typeBadge[tx.type] ?? "",
                    )}
                  >
                    {tx.type}
                  </span>
                </TableCell>
                <TableCell
                  mobileLabel={t("ticker")}
                  className="text-foreground font-mono text-xs font-medium"
                >
                  {tx.ticker}
                </TableCell>
                <TableCell
                  mobileLabel={t("quantity")}
                  className="text-muted-foreground text-right font-mono text-xs"
                >
                  {tx.qty}
                </TableCell>
                <TableCell
                  mobileLabel={t("unit-price")}
                  className="text-muted-foreground text-right font-mono text-xs"
                >
                  {formatSample(tx.unitPrice)}
                </TableCell>
                <TableCell
                  mobileLabel={t("total")}
                  className="text-foreground text-right font-mono text-xs font-medium"
                >
                  {formatSample(tx.total)}
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </PreviewTable>
      </PreviewCard>
    </div>
  );
};

export default PortfolioTransactionsEmptyState;
