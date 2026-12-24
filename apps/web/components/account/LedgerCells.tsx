"use client";

import { useLocale } from "next-intl";

import { DateBlock } from "@/components/ui/DateBlock";
import { cn } from "@/lib/utils";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

/**
 * The ledger's date cell: the same date block as every other list, on the
 * first row of each day only, so a day reads as one group. The first row of a
 * month in another year names the year too. A date-only bank booking shows on
 * its own date.
 */
export function LedgerDateCell({
  date,
  isMonthStart,
  isDayStart,
  className,
}: {
  date: string;
  isMonthStart: boolean;
  isDayStart: boolean;
  className?: string;
}) {
  const value = transactionDisplayDate(date);
  if (Number.isNaN(value.getTime())) {
    return <span className="text-muted-foreground">—</span>;
  }
  if (!isDayStart && !isMonthStart) {
    return <span className={cn("block w-9", className)} />;
  }

  return (
    <span className={cn("flex w-9 flex-col items-center", className)}>
      <DateBlock date={value} />
      {isMonthStart && value.getFullYear() !== new Date().getFullYear() ? (
        <span className="text-muted-foreground text-xs">
          {value.getFullYear()}
        </span>
      ) : null}
    </span>
  );
}

/** The month and year a run of rows belongs to, for the phone list's breaks. */
export function LedgerMonthLabel({ date }: { date: string }) {
  const locale = useLocale();
  const value = transactionDisplayDate(date);
  if (Number.isNaN(value.getTime())) return null;
  return (
    <>
      {new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
      }).format(value)}
    </>
  );
}
