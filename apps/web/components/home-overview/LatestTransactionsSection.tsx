"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import TransactionsList from "@/components/account/TransactionsList";
import { buttonVariants } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Link } from "@/components/ui/Link";
import {
  RowsSkeleton,
  Section,
  SectionEmpty,
  SectionRow,
} from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useAccounts from "@/lib/api/account/useAccounts";
import useAccountsCashflow from "@/lib/api/account/useAccountsCashflow";
import useCreditCardSummaries from "@/lib/api/account/useCreditCardSummaries";
import useTransactionReviewSummary from "@/lib/api/account/useTransactionReviewSummary";
import useLoans from "@/lib/api/loan/useLoans";
import useRecurringOccurrences from "@/lib/api/recurring/useRecurringOccurrences";
import { useReturnVisit } from "@/lib/home/ReturnVisitProvider";
import {
  dayKey,
  DAYS_AHEAD,
  DAYS_BACK,
  timelineDays,
  upcomingPayments,
} from "@/lib/home/timeline";
import type { MemberFilter } from "@/lib/household/member-attribution";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import { CashflowTimeline, TimelineKey } from "./CashflowTimeline";
import { UpcomingSection } from "./UpcomingSection";
import { LATEST_SHOWN, useHomeLatestTransactions } from "./useHomeTransactions";

/**
 * The review inbox at a glance, above the latest transactions: how many rows are
 * waiting, what they add up to, and the way in. With nothing waiting it is not
 * there. It is not a dashboard section of its own —
 * it belongs to the latest-transactions block, so hiding that block hides it too.
 *
 * The amount goes through `useFormatCurrency()`, which masks it in privacy mode.
 */
function ReviewStatusRow() {
  const t = useTranslations("homeOverview.latest");
  const formatCurrency = useFormatCurrency();
  const summary = useTransactionReviewSummary();
  const returning = useReturnVisit();
  const { canWrite } = useHouseholdWriteAccess();
  const accounts = useAccounts({ enabled: false });
  const review = summary.data;

  // The summary may still be cached when the household or the last edit share changes.
  if (!canWrite || accounts.data?.accounts.every((account) => account.myAccess === "read"))
    return null;
  if (returning?.promoted || summary.isError || !review || review.count === 0)
    return null;

  return (
    <div className="border-border mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b pb-4">
      <p className="text-muted-foreground text-sm">
        {t("review-summary", {
          amount: formatCurrency(review.totalAbs, review.currency),
          count: review.count,
        })}
      </p>
      <Link
        href="/accounts/transactions/review"
        onClick={() => returning?.visit.cancelWeekly()}
        className={buttonVariants({ size: "sm", variant: "secondary" })}
      >
        {t("review-now")}
      </Link>
    </div>
  );
}

const addDaysTo = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/**
 * Money by day: what moved and what comes next on one line, then the latest
 * transactions beside the next payments. One section of the home, so it moves
 * and hides as one. `aside` is the section that shares its right column.
 *
 * With a member's filter it only looks back: bills and loans are the
 * household's and do not take the filter.
 */
export function LatestTransactionsSection({
  member = null,
  hideEmpty = false,
  aside,
}: {
  /** One member's transactions, or Shared's; null for everyone's. */
  member?: MemberFilter;
  /** Home already presents the ways to add a first account. */
  hideEmpty?: boolean;
  aside?: ReactNode;
} = {}) {
  const t = useTranslations("homeOverview.latest");
  const tTimeline = useTranslations("homeOverview.timeline");
  const { latest, memberKeys, today } = useHomeLatestTransactions(member);
  const household = !memberKeys;

  const back = household ? DAYS_BACK : DAYS_BACK + DAYS_AHEAD;
  const ahead = household ? DAYS_AHEAD : 0;
  const until = addDaysTo(today, DAYS_AHEAD);
  const daily = useAccountsCashflow({
    fromDate: addDaysTo(today, -back),
    toDate: today,
    groupBy: "day",
    ...(memberKeys ? { memberKeys } : {}),
  });
  const bills = useRecurringOccurrences(
    dayKey(addDaysTo(today, -DAYS_BACK)),
    dayKey(until),
    { enabled: household },
  );
  const loans = useLoans({ enabled: household });
  const cards = useCreditCardSummaries(null, { enabled: household });

  if (latest.isPending) {
    if (hideEmpty) return aside ?? null;
    return (
      <>
        <Section id="latest-heading" title={tTimeline("title")} busy>
          <RowsSkeleton rows={LATEST_SHOWN} />
        </Section>
        {aside}
      </>
    );
  }

  if (latest.error) {
    return (
      <>
        <Section id="latest-heading" title={tTimeline("title")}>
          <DataLoadError
            error={latest.error}
            onRetry={() => void latest.refetch()}
          />
        </Section>
        {aside}
      </>
    );
  }

  const transactions = latest.data.transactions.slice(0, LATEST_SHOWN);
  // An offline account with only its opening balance has no real transaction (that row's key is
  // negative), so the review status stays out of it, exactly as for an empty account.
  const hasTransactions = transactions.some(
    (transaction) => transaction.transactionKey > 0,
  );
  const upcomingBusy =
    household && (bills.isPending || loans.isPending || cards.isPending);
  const payments = household
    ? upcomingPayments({
        bills: bills.data?.items ?? [],
        installments: bills.data?.installments,
        transactions: latest.data.transactions,
        loans: loans.data?.loans ?? [],
        cards: cards.data?.creditCards ?? [],
        today,
        until,
      })
    : [];

  const upcomingFailed = Boolean(bills.error || loans.error || cards.error);

  if (
    transactions.length === 0 &&
    payments.length === 0 &&
    (!upcomingBusy || hideEmpty) &&
    !upcomingFailed
  ) {
    if (hideEmpty) return aside ?? null;
    return (
      <>
        <Section id="latest-heading" title={tTimeline("title")}>
          <SectionEmpty
            title={t("empty-title")}
            body={t("empty-body")}
            action={
              <Link
                href="/accounts"
                className={buttonVariants({ variant: "secondary" })}
              >
                {t("action")}
              </Link>
            }
          />
        </Section>
        {aside}
      </>
    );
  }

  const currency = daily.data?.completeness?.currencyCode;
  const days = timelineDays({
    cashflow: daily.data?.cashflow ?? [],
    payments,
    currency,
    today,
    back,
    ahead,
  });
  const drawn = days.some(
    (day) => day.moneyIn > 0 || day.moneyOut > 0 || day.due > 0,
  );

  // A bill still loading may yet be drawn.
  const loading =
    daily.isPending || (!drawn && !daily.error && upcomingBusy);

  const lists = (
    <>
      <Section
        id="latest-heading"
        title={tTimeline("until-today")}
        aside={<Link href="/accounts/transactions">{t("all")}</Link>}
      >
        {hasTransactions ? <ReviewStatusRow /> : null}
        {transactions.length > 0 ? (
          <TransactionsList transactions={transactions} limit={LATEST_SHOWN} />
        ) : (
          <p className="text-muted-foreground text-sm">{t("empty-body")}</p>
        )}
      </Section>
      {household || aside ? (
        <div className="flex flex-col gap-12">
          {household ? (
            <UpcomingSection
              payments={payments}
              busy={upcomingBusy}
              failed={upcomingFailed}
            />
          ) : null}
          {aside}
        </div>
      ) : null}
    </>
  );

  // No money moved or is due in these days: a heading over the two lists would say nothing.
  if (
    !loading &&
    !drawn &&
    !daily.error &&
    daily.data?.completeness?.isComplete !== false
  ) {
    return <SectionRow>{lists}</SectionRow>;
  }

  return (
    <Section
      id="timeline-heading"
      title={tTimeline("title")}
      aside={
        drawn ? <TimelineKey withDue={days.some((day) => day.due > 0)} /> : null
      }
    >
      {loading ? (
        <Skeleton className="h-56" aria-hidden="true" />
      ) : daily.error ? (
        <DataLoadError
          error={daily.error}
          onRetry={() => void daily.refetch()}
        />
      ) : (
        <>
          {drawn ? <CashflowTimeline days={days} currency={currency} /> : null}
          <UnconvertedAmountsNotice
            completeness={daily.data?.completeness}
            className="mt-3 max-w-prose"
          />
        </>
      )}
      <div className="mt-8 grid gap-12 lg:grid-cols-2 lg:gap-16 lg:has-[>:only-child]:grid-cols-1 [&_section]:border-t-0 [&_section]:pt-0 [&>*]:min-w-0">
        {lists}
      </div>
    </Section>
  );
}
