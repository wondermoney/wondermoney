"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/layout/PageHeader";
import { PreviewCard, PreviewTable } from "@/components/preview/PreviewCard";
import { Button } from "@/components/ui/button";
import { TableCell } from "@/components/ui/Table/Cell";
import { TableHead } from "@/components/ui/Table/Head";
import { TableRow } from "@/components/ui/Table/Row";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

interface PortfolioTransactionsEmptyStateProps {
  onAddTransaction: () => void;
  noPortfolios?: boolean;
}

const sampleTransactions = [
  {
    date: new Date(2026, 1, 14),
    type: "buy",
    ticker: "AAPL",
    qty: 10,
    unitPrice: 185.2,
    total: 1852,
  },
  {
    date: new Date(2026, 1, 10),
    type: "buy",
    ticker: "VWCE",
    qty: 15,
    unitPrice: 109.4,
    total: 1641,
  },
  {
    date: new Date(2026, 1, 5),
    type: "buy",
    ticker: "MSFT",
    qty: 5,
    unitPrice: 392.1,
    total: 1960.5,
  },
  {
    date: new Date(2026, 0, 28),
    type: "sell",
    ticker: "TSLA",
    qty: 3,
    unitPrice: 270,
    total: 810,
  },
] as const;

const PortfolioTransactionsEmptyState: React.FC<
  PortfolioTransactionsEmptyStateProps
> = ({ onAddTransaction, noPortfolios = false }) => {
  const t = useTranslations();
  const formatSample = useSampleMoney();
  const formatShortDate = useFormatShortDate();

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <PageHeader
        title={t("transactions")}
        description={
          noPortfolios
            ? t("portfolio-transactions-no-portfolio-description")
            : t("portfolio-transactions-empty-description")
        }
      />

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
                  {formatShortDate(tx.date, { alwaysShowYear: true })}
                </TableCell>
                <TableCell mobileLabel={t("type")}>
                  <span
                    className="bg-muted text-muted-foreground border-border inline-block rounded-sm border px-2 py-1 text-xs font-medium"
                  >
                    {t(tx.type)}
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
