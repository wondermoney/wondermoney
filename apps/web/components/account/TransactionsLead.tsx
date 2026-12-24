"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { Link } from "@/components/ui/Link";
import { LeadStat } from "@/components/ui/PageLead";
import { Skeleton } from "@/components/ui/skeleton";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useTransactionReviewSummary from "@/lib/api/account/useTransactionReviewSummary";
import useTransactions, {
  type GetTransactionRequest,
} from "@/lib/api/account/useTransactions";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

/**
 * The figures above the ledger: how many transactions the current view holds,
 * money in and out over the date range, and how many still need review.
 *
 * Money in and out are the transaction list's own sums (`moneyIn`,
 * `moneyOut`) for the date range alone, with the rows the home's cash flow
 * leaves out left out here too: transfers between the household's own
 * accounts, and money in categories that don't count as spending (savings,
 * investments). Summed by the same query as its count and in the viewer's
 * currency, a partner's rows converted. They cover every account whatever the table's filters, and the
 * caption says so. They are labelled with the currency that response names
 * (`completeness.currencyCode`), never an account's; without one, the plain figure.
 *
 * The review count is the inbox's own (`review-summary`): every transaction
 * waiting for review, whatever the date range, as the link leads there.
 */
export function TransactionsLead({
  fromDate,
  toDate,
  exactRange,
  viewTotal,
}: {
  fromDate?: Date;
  toDate?: Date;
  /** A report link's own range, which the list is on too. */
  exactRange?: GetTransactionRequest["exactRange"];
  /** The server's count for the rows the table holds, filters included. */
  viewTotal?: number | null;
}) {
  const t = useTranslations("transactionsPage");
  const formatNumber = useFormatNumber();
  const flows = useTransactions({
    fromDate,
    toDate,
    ...(exactRange ? { exactRange } : {}),
    limit: 1,
    excludeTransfers: true,
    excludeNonSpending: true,
  });
  const unreviewed = useTransactionReviewSummary();
  const currency = flows.data?.completeness?.currencyCode ?? null;
  const moneyIn = flows.data?.moneyIn ?? 0;
  const moneyOut = flows.data?.moneyOut ?? 0;
  const reviewCount = unreviewed.data?.count;

  const figure = (loading: boolean, value: ReactNode) =>
    loading ? <Skeleton className="h-7 w-28" aria-hidden="true" /> : value;

  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-wrap gap-x-8 gap-y-4 sm:gap-x-12">
        <LeadStat label={t("money-in")}>
          {figure(
            flows.isPending,
            <Amount
              value={flows.isError ? null : moneyIn}
              currency={currency}
              signed
              className={moneyIn > 0 ? "text-success-text" : undefined}
            />,
          )}
        </LeadStat>
        <LeadStat label={t("money-out")}>
          {figure(
            flows.isPending,
            <Amount
              value={flows.isError ? null : -moneyOut}
              currency={currency}
            />,
          )}
        </LeadStat>
        <LeadStat label={t("in-view")}>
          {viewTotal == null ? "—" : formatNumber(viewTotal)}
        </LeadStat>
        {unreviewed.isPending || reviewCount === 0 ? null : (
          <LeadStat label={t("needs-review")}>
            {reviewCount ? (
              <Link
                href="/accounts/transactions/review"
                className="text-warning-text relative underline underline-offset-4 after:absolute after:-inset-3 after:content-['']"
              >
                <span aria-hidden="true">{formatNumber(reviewCount)}</span>
                <span className="sr-only">
                  {t("review-count", { count: reviewCount })}
                </span>
              </Link>
            ) : (
              "—"
            )}
          </LeadStat>
        )}
      </dl>
      <p className="text-muted-foreground max-w-prose text-xs">
        {t("flows-caption")}
      </p>
      <UnconvertedAmountsNotice
        completeness={flows.data?.completeness ?? undefined}
        className="text-xs"
      />
    </div>
  );
}
