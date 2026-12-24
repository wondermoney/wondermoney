"use client";
import {
  Car,
  GraduationCap,
  House,
  Landmark,
  type LucideIcon,
  UserRound,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import LoanProgressIndicator from "@/components/loan/LoanProgressIndicator";
import { Amount } from "@/components/ui/Amount";
import { IconTile } from "@/components/ui/IconTile";
import { Link } from "@/components/ui/Link";
import { Table } from "@/components/ui/Table";
import type { LoanListItem, LoanType } from "@/lib/api/loan/types";
import { LOAN_TYPE_LABEL_KEY } from "@/lib/loans/loan-labels";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

const TYPE_ICON: Record<LoanType, LucideIcon> = {
  AUTO_LOAN: Car,
  MORTGAGE: House,
  OTHER: Landmark,
  PERSONAL_LOAN: UserRound,
  STUDENT_LOAN: GraduationCap,
};

/** A payment date is a calendar day; read it as one, not as UTC midnight. */
const calendarDay = (iso: string) => {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
};

export default function LoansTable({
  loans,
  onRowClick,
}: {
  loans: LoanListItem[];
  onRowClick: (loanKey: number) => void;
}) {
  const t = useTranslations("loans");
  const formatPercentage = useFormatPercentage();
  const formatShortDate = useFormatShortDate();
  const columns = useMemo(
    () => [
      {
        accessorKey: "name",
        header: t("table.loan"),
        cell: ({ row }: { row: { original: LoanListItem } }) => (
          <div className="flex min-w-40 items-center gap-3">
            <IconTile icon={TYPE_ICON[row.original.type] ?? Landmark} />
            <div className="min-w-0">
              <div className="text-foreground font-medium">
                {row.original.name}
              </div>
              <div className="text-muted-foreground text-xs">
                {[
                  t(
                    `types.${LOAN_TYPE_LABEL_KEY[row.original.type] ?? "other"}`,
                  ),
                  row.original.providerName,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "progress",
        header: t("table.progress"),
        cell: ({ row }: { row: { original: LoanListItem } }) =>
          typeof row.original.progressPercentage === "number" ? (
            <LoanProgressIndicator
              className="min-w-40"
              value={row.original.progressPercentage}
              label={t("summary.progressLabel", {
                value: Math.round(
                  Math.max(0, Math.min(100, row.original.progressPercentage)),
                ),
              })}
            />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "nextPayment",
        header: () => (
          <div className="text-right">{t("table.nextPayment")}</div>
        ),
        cell: ({ row }: { row: { original: LoanListItem } }) => (
          <div className="text-right whitespace-nowrap">
            <Amount
              value={row.original.regularPaymentAmount}
              currency={row.original.currency.code}
              className="font-mono"
            />
            <div className="text-muted-foreground text-xs">
              {row.original.nextPaymentDate
                ? formatShortDate(calendarDay(row.original.nextPaymentDate))
                : "—"}
            </div>
          </div>
        ),
      },
      {
        id: "rate",
        header: () => <div className="text-right">{t("table.rate")}</div>,
        cell: ({ row }: { row: { original: LoanListItem } }) => (
          <div className="text-right font-mono">
            {typeof row.original.annualInterestRateBps === "number"
              ? formatPercentage(row.original.annualInterestRateBps / 10000, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : "—"}
          </div>
        ),
      },
      {
        accessorKey: "outstandingPrincipal",
        // A figure column's head sits over its figures, on the right.
        header: () => (
          <div className="text-right">{t("table.outstanding")}</div>
        ),
        cell: ({ row }: { row: { original: LoanListItem } }) => (
          <div className="text-right">
            <Amount
              value={row.original.outstandingPrincipal}
              currency={row.original.currency.code}
              className="font-mono"
            />
          </div>
        ),
      },
    ],
    [t, formatPercentage, formatShortDate],
  );
  return (
    <>
      {/* Phone: each loan restacks; what is owed never scrolls off-screen. */}
      <ul className="border-border divide-border divide-y border-y md:hidden">
        {loans.map((loan) => (
          <li key={loan.loanKey}>
            <Link
              href={`/loans/${loan.loanKey}`}
              className="flex flex-col gap-3 py-4"
            >
              <span className="flex items-center gap-3">
                <IconTile icon={TYPE_ICON[loan.type] ?? Landmark} />
                <span className="min-w-0 flex-1">
                  <span className="text-foreground block truncate text-sm font-medium">
                    {loan.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {t(`types.${LOAN_TYPE_LABEL_KEY[loan.type] ?? "other"}`)}
                  </span>
                </span>
                <Amount
                  value={loan.outstandingPrincipal}
                  currency={loan.currency.code}
                  className="shrink-0 font-mono text-sm"
                />
              </span>
              {typeof loan.progressPercentage === "number" ? (
                <LoanProgressIndicator
                  value={loan.progressPercentage}
                  label={t("summary.progressLabel", {
                    value: Math.round(
                      Math.max(0, Math.min(100, loan.progressPercentage)),
                    ),
                  })}
                />
              ) : null}
              {loan.nextPaymentDate ? (
                <span className="text-muted-foreground flex justify-between gap-3 text-xs">
                  <span>
                    {t("table.nextPayment")}{" "}
                    {formatShortDate(calendarDay(loan.nextPaymentDate))}
                  </span>
                  <Amount
                    value={loan.regularPaymentAmount}
                    currency={loan.currency.code}
                    className="font-mono"
                  />
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      <div className="max-md:hidden">
        <Table
          columns={columns as any}
          data={loans}
          variant="ledger"
          withScrollAffordance
          onRowClick={(row) => onRowClick(row.original.loanKey)}
        />
      </div>
    </>
  );
}
