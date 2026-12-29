"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";

import TransactionsList from "@/components/account/TransactionsList";
import { BalanceSheetSides } from "@/components/home-overview/BalanceSheetSection";
import { NetWorthChangeLine } from "@/components/home-overview/NetWorthHero";
import { NetWorthTrend } from "@/components/home-overview/NetWorthTrend";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { Link } from "@/components/ui/Link";
import { Measure } from "@/components/ui/Measure";
import {
  LEAD_CHART_CLASS,
  LeadFigure,
  LeadStat,
  PageLead,
  PageLeadSkeleton,
} from "@/components/ui/PageLead";
import {
  RowsSkeleton,
  Section,
  SectionEmpty,
  SectionRow,
} from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import type { Transaction } from "@/lib/api/account/useTransactions";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import {
  useExampleBudgets,
  useExampleNetWorth,
  useExampleNetWorthHistory,
  useExampleTransactions,
} from "@/lib/example/useExample";
import {
  balanceSheet,
  monthSummary,
  netWorthChanges,
} from "@/lib/home/month-overview";
import { monthlyNetWorthPoints } from "@/lib/reports/net-worth-labels";
import { convertBudgetTemplatesIntoRows } from "@/lib/utils/budget";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

import { ExampleHeading } from "./ExampleHeading";

const LATEST = 6;

/** The transactions as rows to read: an installment's badge would open the plan in the app. */
export function readOnlyRows(transactions: Transaction[]): Transaction[] {
  return transactions.map((row) => ({ ...row, installment: null }));
}

function NetWorth() {
  const t = useTranslations("homeOverview");
  const netWorth = useExampleNetWorth();
  const history = useExampleNetWorthHistory();
  const today = useMemo(() => new Date(), []);
  const points = useMemo(
    () => (history.data ? monthlyNetWorthPoints(history.data.data) : []),
    [history.data],
  );

  if (netWorth.isPending) return <PageLeadSkeleton />;
  if (netWorth.error)
    return (
      <DataLoadError
        error={netWorth.error}
        onRetry={() => void netWorth.refetch()}
      />
    );

  const summary = netWorth.data.netWorth;
  const currency = summary.currencyCode ?? "EUR";
  const sheet = balanceSheet(summary);
  const { lastMonth, overHistory } = netWorthChanges(
    points,
    summary.netWorth,
    today,
  );

  return (
    <>
      <PageLead
        figure={<LeadFigure value={summary.netWorth} currency={currency} />}
        stats={
          <>
            <LeadStat label={t("sheet.own")}>
              <Amount value={sheet.ownTotal} currency={currency} />
            </LeadStat>
            <LeadStat label={t("sheet.owe")}>
              <Amount value={sheet.oweTotal} currency={currency} />
            </LeadStat>
          </>
        }
        aside={
          history.isPending ? (
            <Skeleton className={LEAD_CHART_CLASS} aria-hidden="true" />
          ) : (
            <NetWorthTrend points={points} currency={currency} />
          )
        }
      >
        {[lastMonth, overHistory].map((change) =>
          change ? (
            <NetWorthChangeLine
              key={change.since}
              change={change}
              currency={currency}
              today={today}
            />
          ) : null,
        )}
      </PageLead>
      <Section id="example-sheet-heading" title={t("sheet.title")}>
        <BalanceSheetSides netWorth={summary} sheet={sheet} />
      </Section>
    </>
  );
}

function BudgetMonth({ budget }: { budget: BudgetFull }) {
  const t = useTranslations("homeOverview.month");
  const formatCurrency = useFormatCurrency();
  const currency = budget.currencyCode;
  const { isOverspent, left, planned, spent } = monthSummary(
    convertBudgetTemplatesIntoRows(budget.categories),
    currency,
  );
  const money = (value: number) => (
    <Amount value={value} currency={currency} className="font-mono" />
  );

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 gap-y-2">
      <h3 className="text-foreground text-base font-medium">
        <Link
          href="/example/budgets"
          prefetch={false}
          className="inline-flex min-h-11 items-center hover:underline lg:min-h-0"
        >
          {budget.name}
        </Link>
      </h3>
      <p className="flex items-baseline gap-2 text-right">
        <Amount
          value={left}
          currency={currency}
          tone="threshold"
          className="font-mono text-2xl font-medium"
        />
        <span className="text-muted-foreground text-sm">
          {t(isOverspent ? "overspent" : "left")}
        </span>
      </p>
      <Measure
        className="col-span-2"
        spent={spent}
        planned={planned}
        label={t("measure-label", {
          name: budget.name,
          spent: formatCurrency(spent, currency),
          planned: formatCurrency(planned, currency),
        })}
      />
      <p className="text-muted-foreground col-span-2 text-sm">
        {t.rich("spent-of", {
          spent: () => money(spent),
          planned: () => money(planned),
        })}
      </p>
    </li>
  );
}

/** Net worth, the latest transactions and this month's budget: Home, of the example household. */
export function ExampleHome() {
  const t = useTranslations("homeOverview");
  const transactions = useExampleTransactions();
  const budgets = useExampleBudgets();

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <ExampleHeading>{t("net-worth.title")}</ExampleHeading>
      <NetWorth />
      <SectionRow>
        <Section
          id="example-latest-heading"
          title={t("timeline.until-today")}
          busy={transactions.isPending}
          aside={
            <Link href="/example/transactions" prefetch={false}>
              {t("latest.all")}
            </Link>
          }
        >
          {transactions.isPending ? (
            <RowsSkeleton rows={LATEST} />
          ) : transactions.error ? (
            <DataLoadError
              error={transactions.error}
              onRetry={() => void transactions.refetch()}
            />
          ) : (
            <TransactionsList
              transactions={readOnlyRows(transactions.data.transactions)}
              limit={LATEST}
            />
          )}
        </Section>
        <Section
          id="example-month-heading"
          title={t("month.title")}
          busy={budgets.isPending}
        >
          {budgets.isPending ? (
            <RowsSkeleton rows={2} />
          ) : budgets.error ? (
            <DataLoadError
              error={budgets.error}
              onRetry={() => void budgets.refetch()}
            />
          ) : budgets.data.budgets.length === 0 ? (
            <SectionEmpty title={t("budget-empty.title")} />
          ) : (
            <ul className="flex flex-col gap-6">
              {budgets.data.budgets.map((budget) => (
                <BudgetMonth key={budget.budgetKey} budget={budget} />
              ))}
            </ul>
          )}
        </Section>
      </SectionRow>
    </div>
  );
}
