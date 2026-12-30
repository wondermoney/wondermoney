"use client";

import { useTranslations } from "next-intl";

import { McpDiscoveryCard } from "@/components/activation/McpDiscoveryCard";
import { WeeklyReviewHistory } from "@/components/activation/WeeklySummary";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { ReportFiltersBar } from "@/components/reports/filters/ReportFiltersBar";
import {
  BudgetVsActualReport,
  CashflowReport,
  MonthComparisonReport,
  NetWorthHistoryReport,
  PortfolioPerformanceReport,
  SankeyReport,
  SpendingByCategoryReport,
  SpendingVsNormalReport,
} from "@/components/reports/reports";
import { Button } from "@/components/ui/button";
import { SectionEmpty } from "@/components/ui/RuledSection";
import { Link } from "@/i18n/navigation";
import useAccounts from "@/lib/api/account/useAccounts";

export default function ReportsPage() {
  const t = useTranslations("reports");
  const tRoot = useTranslations();
  const { data: accountsData } = useAccounts();
  const hasAccounts = accountsData ? accountsData.accounts.length > 0 : true;

  return (
    <PageShell className="gap-6">
      {!hasAccounts ? (
        <>
          <PageHeader title={t("title")} />
          <WeeklyReviewHistory />
          <SectionEmpty
            title={tRoot("connect-your-bank-account")}
            body={tRoot("bank-connection-description")}
            action={
              <Button asChild>
                <Link href="/accounts">{tRoot("add-account")}</Link>
              </Button>
            }
          />
          <McpDiscoveryCard />
        </>
      ) : (
        <>
          <ReportFiltersBar title={<PageHeader title={t("title")} />} />
          <WeeklyReviewHistory />
          <div className="flex flex-col gap-8 sm:gap-12">
            {/* What the period left, then where the money went, then the
                comparisons. The tables are five and six columns: side by
                side, each was cut off at 1280. */}
            <CashflowReport fallback={<McpDiscoveryCard />} />
            <SpendingByCategoryReport />
            <SankeyReport />
            <MonthComparisonReport />
            <SpendingVsNormalReport />
            <NetWorthHistoryReport />
            <BudgetVsActualReport />
            <PortfolioPerformanceReport />
          </div>
        </>
      )}
    </PageShell>
  );
}
