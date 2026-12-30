"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

import { InstallmentBadge } from "@/components/installments/InstallmentBadge";
import { Amount } from "@/components/ui/Amount";
import { DateBlock } from "@/components/ui/DateBlock";
import type {
  ForecastInstallment,
  ForecastOccurrence,
} from "@/lib/api/account/useAccountForecast";
import { cn } from "@/lib/utils";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

interface ProjectedTransactionsProps {
  className?: string;
  occurrences: ForecastOccurrence[];
  /** Upcoming card installments, projections too; listed with the recurring ones by date. */
  installments?: ForecastInstallment[];
}

interface ProjectedRow {
  key: string;
  name: string;
  date: string;
  amount: number;
  currency: string;
  installment: ForecastInstallment | null;
}

/** Recurring occurrences and upcoming installments as one date-ordered list. */
export function projectedRows(
  occurrences: readonly ForecastOccurrence[],
  installments: readonly ForecastInstallment[] = [],
): ProjectedRow[] {
  return [
    ...occurrences.map((occurrence, index) => ({
      // A late pending payment and the next one can fall on the same day.
      key: `${occurrence.seriesKey}-${occurrence.date}-${index}`,
      name: occurrence.name,
      date: occurrence.date,
      amount: occurrence.amount,
      currency: occurrence.currency,
      installment: null,
    })),
    ...installments.map((installment) => ({
      key: `installment-${installment.installmentPlanKey}-${installment.installmentNumber}`,
      name: installment.name,
      date: installment.date,
      amount: installment.amount,
      currency: installment.currency,
      installment,
    })),
  ].sort((left, right) => left.date.localeCompare(right.date));
}

/**
 * The recurring payments and card installments still to come, above an account's transaction
 * list.
 *
 * These are projections, not transactions: they are rendered outside the ledger (so no filter,
 * selection, edit or total sees them), muted and marked "Projected". Nothing is
 * created until the person records one.
 */
export default function ProjectedTransactions({
  className,
  occurrences,
  installments,
}: ProjectedTransactionsProps) {
  const t = useTranslations();
  const rows = projectedRows(occurrences, installments);

  if (rows.length === 0) return null;

  return (
    <section
      aria-label={t("forecast.projectedTransactions")}
      className={cn("border-border border-b", className)}
    >
      <details className="group">
        <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 rounded-md py-2 text-sm focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
          <ChevronDown
            className="size-4 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
          <span className="text-foreground font-medium">
            {t("forecast.projectedTransactions")}{" "}
            <span className="text-muted-foreground font-mono text-xs">
              ({rows.length})
            </span>
          </span>
          <span className="text-muted-foreground ml-auto text-xs">
            {t("forecast.notCounted")}
          </span>
        </summary>
        <ProjectedList rows={rows} />
      </details>
    </section>
  );
}

export function ProjectedList({
  rows,
  listRef,
}: {
  rows: ProjectedRow[];
  listRef?: React.Ref<HTMLUListElement>;
}) {
  const t = useTranslations();
  return (
    <ul ref={listRef} className="divide-border border-border divide-y border-t">
      {rows.map((occurrence) => (
        <li key={occurrence.key} className="flex items-center gap-3 py-3">
          <DateBlock
            date={transactionDisplayDate(`${occurrence.date}T00:00:00.000Z`)}
            className="text-muted-foreground"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <p className="text-foreground truncate text-sm font-medium">
                {occurrence.name}
              </p>
              <InstallmentBadge installment={occurrence.installment} />
            </div>
            <p className="text-muted-foreground text-xs">
              {t("forecast.projected")}
            </p>
          </div>
          <Amount
            value={-occurrence.amount}
            currency={occurrence.currency}
            className="text-muted-foreground shrink-0 font-mono text-sm"
          />
        </li>
      ))}
    </ul>
  );
}
