"use client";

import { keepPreviousData } from "@tanstack/react-query";
import { FolderPlus, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { WritersOnly } from "@/components/household/WritersOnly";
import {
  PageActionsMenu,
  useImportTransactionsAction,
  useTimeframeOptions,
} from "@/components/layout/PageActionsMenu";
import { PageHeader } from "@/components/layout/PageHeader";
import PortfolioBenchmarkChart from "@/components/portfolio/PortfolioBenchmarkChart";
import PortfolioBreakdown from "@/components/portfolio/PortfolioBreakdown";
import PortfolioCalendar from "@/components/portfolio/PortfolioCalendar";
import PortfolioClosedPositions from "@/components/portfolio/PortfolioClosedPositions";
import PortfolioCreateDialog from "@/components/portfolio/PortfolioCreateDialog";
import PortfolioDashboardSummary from "@/components/portfolio/PortfolioDashboardSummary";
import PortfolioDividendIncome from "@/components/portfolio/PortfolioDividendIncome";
import PortfolioEmptyState from "@/components/portfolio/PortfolioEmptyState";
import PortfolioPerformanceChart from "@/components/portfolio/PortfolioPerformanceChart";
import PortfolioPositions from "@/components/portfolio/PortfolioPositions";
import PortfolioRealizedGains from "@/components/portfolio/PortfolioRealizedGains";
import PortfolioReturns from "@/components/portfolio/PortfolioReturns";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import PortfolioTransactionImportModal from "@/components/portfolio/PortfolioTransactionImportModal";
import { HelpHint } from "@/components/ui/help-hint";
import { Section, SectionRow } from "@/components/ui/RuledSection";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import {
  type Period,
  useAggregateDashboard,
} from "@/lib/api/portfolio/usePortfolioDashboard";
import usePortfolioMetrics from "@/lib/api/portfolio/usePortfolioMetrics";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import usePortfoliosHoldings from "@/lib/api/portfolio/usePortfoliosHoldings";
import { useUser } from "@/lib/auth/user-context";
import { getDocsLink } from "@/lib/docs-links";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import { useWriterForm } from "@/lib/household/useStaysOpen";
import {
  cancelFirstRunHandoff,
  completeFirstRunHandoff,
  getFirstRunStepRoute,
} from "@/lib/onboarding/firstRunOnboarding";
import { getPortfolioFromDate } from "@/lib/portfolio/portfolio-date-range";
import { createPortfolioImportHandoff } from "@/lib/portfolio/portfolio-modal-transition";

const Portfolio = () => {
  const t = useTranslations();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const router = useRouter();
  const user = useUser();
  const { canWrite } = useHouseholdWriteAccess();
  const portfolioMetricsHref = getDocsLink("portfolioMetrics", locale);

  const timeframes = useTimeframeOptions();
  const [period, setPeriod] = useState<Period>("YTD");
  // One member filter (`?member=`, `lib/household/member-attribution.ts`) for
  // the whole overview: every section keeps the portfolios that member owns,
  // and a former member's under Shared. Absent (everyone, or a household of
  // one), every read is the household's as before.
  const { memberKeys } = useMemberFilter();

  const fromDate = useMemo(() => {
    return getPortfolioFromDate(period);
  }, [period]);

  const {
    data: portfoliosData,
    isError: isPortfoliosError,
    isLoading: isLoadingPortfoliosData,
  } = usePortfolios();
  const {
    data: dashboardData,
    isError: isDashboardError,
    isLoading: isLoadingDashboard,
  } = useAggregateDashboard(
    period,
    // Changing the period or the member keeps the page (and its controls) on
    // screen with the last figures until the new ones arrive.
    { placeholderData: keepPreviousData },
    memberKeys,
  );
  const {
    data: holdingsData,
    error: holdingsError,
    isLoading: isLoadingHoldings,
    refetch: refetchHoldings,
  } = usePortfoliosHoldings(undefined, memberKeys);
  const { data: metricsData } = usePortfolioMetrics(
    fromDate,
    undefined,
    memberKeys,
  );

  const [isCreatePortfolioModalOpen, setIsCreatePortfolioModalOpen] = useState(
    !!searchParams.get("create"),
  );
  const [isAddTransactionModalOpen, setIsAddTransactionModalOpen] =
    useState(false);
  const [isImportTransactionModalOpen, setIsImportTransactionModalOpen] =
    useState(false);
  const showCreatePortfolio = useWriterForm(isCreatePortfolioModalOpen);
  const importAction = useImportTransactionsAction(() =>
    setIsImportTransactionModalOpen(true),
  );
  const openPortfolioCreateModal = () => {
    setIsCreatePortfolioModalOpen(true);
  };

  const handleFirstRunPortfolioCreated = () => {
    const handled = completeFirstRunHandoff(
      "portfolio",
      {
        portfolioStep: "started",
        currentStep: "completion",
      },
      user?.id,
    );

    if (handled) {
      router.replace(getFirstRunStepRoute("completion"));
    }
  };

  const handleFirstRunPortfolioCancel = () => {
    if (cancelFirstRunHandoff("portfolio", "completion", user?.id)) {
      router.replace(getFirstRunStepRoute("completion"));
    }
  };

  if (isLoadingPortfoliosData || isLoadingDashboard) {
    return <Spinner />;
  }

  const hasPortfolios =
    !isLoadingPortfoliosData &&
    portfoliosData?.portfolios &&
    portfoliosData.portfolios.length > 0;

  if (!hasPortfolios) {
    return (
      <>
        <PortfolioEmptyState onCreatePortfolio={openPortfolioCreateModal} />
        <PortfolioCreateDialog
          isOpen={showCreatePortfolio}
          setOpen={(open) => {
            setIsCreatePortfolioModalOpen(open);
            if (!open) handleFirstRunPortfolioCancel();
          }}
          showTrigger={false}
          onPortfolioCreated={handleFirstRunPortfolioCreated}
        />
      </>
    );
  }

  const summary = dashboardData?.summary;
  const periodLabel =
    timeframes.find((option) => option.value === period)?.label ?? "";
  const metrics = metricsData?.metrics
    ? {
        ...metricsData.metrics,
        readiness:
          metricsData.metrics.readiness ?? metricsData.readiness?.metrics,
      }
    : undefined;

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("navigation.portfolio")}
          badge={
            <HelpHint
              href={portfolioMetricsHref}
              className="hidden rounded-full p-1 hover:no-underline sm:inline-flex [&_span]:sr-only [&_svg]:size-4"
            >
              {t("help-hint-portfolios")}
            </HelpHint>
          }
          actions={
            <>
              <MemberFilterControl className="w-40 sm:w-44" />
              <PageActionsMenu
                actions={
                  canWrite
                    ? [
                        {
                          icon: FolderPlus,
                          label: t("create-portfolio"),
                          onSelect: openPortfolioCreateModal,
                        },
                        importAction,
                      ]
                    : []
                }
                timeframe={{
                  options: timeframes,
                  value: period,
                  onChange: setPeriod,
                }}
              />
              <PortfolioCreateDialog
                showTrigger={false}
                isOpen={showCreatePortfolio}
                setOpen={(open) => {
                  setIsCreatePortfolioModalOpen(open);
                  if (!open) handleFirstRunPortfolioCancel();
                }}
                onPortfolioCreated={handleFirstRunPortfolioCreated}
              />
              <WritersOnly formOpen={isAddTransactionModalOpen}>
                <PortfolioTransactionAddModal
                  isOpen={isAddTransactionModalOpen}
                  setOpen={setIsAddTransactionModalOpen}
                  onImportTransactions={createPortfolioImportHandoff(
                    setIsAddTransactionModalOpen,
                    setIsImportTransactionModalOpen,
                  )}
                  trigger={
                    <ToolbarAction
                      label={t("add-transaction")}
                      icon={<Plus className="size-4" />}
                    />
                  }
                />
              </WritersOnly>
            </>
          }
        />

        <PortfolioTransactionImportModal
          isOpen={isImportTransactionModalOpen}
          setOpen={setIsImportTransactionModalOpen}
          trigger={null}
        />

        {summary ? (
          <PortfolioDashboardSummary
            summary={summary}
            isAggregate
            chart={
              <section aria-label={t("performance")}>
                <PortfolioPerformanceChart
                  portfolioId={null}
                  period={period}
                  currency={summary.currency}
                  memberKeys={memberKeys}
                />
              </section>
            }
          />
        ) : null}
      </div>

      <PortfolioPositions
        portfolioId={null}
        holdings={holdingsData?.holdings}
        isLoading={isLoadingHoldings}
        error={holdingsError}
        onRetry={() => void refetchHoldings()}
        period={period}
        periodLabel={periodLabel}
        memberKeys={memberKeys}
      />

      <SectionRow>
        <Section
          id="portfolio-breakdown-heading"
          title={t("portfolio-overview.portfolios")}
        >
          <PortfolioBreakdown portfolios={dashboardData?.portfolios ?? []} />
        </Section>
        <div className="flex flex-col gap-12">
          <PortfolioDividendIncome
            portfolioId={null}
            currency={summary?.currency}
            holdings={holdingsData?.holdings}
            memberKeys={memberKeys}
          />
          <Section
            id="portfolio-calendar-heading"
            title={t("portfolio-overview.upcoming")}
          >
            <PortfolioCalendar
              holdings={holdingsData?.holdings}
              memberKeys={memberKeys}
            />
          </Section>
        </div>
      </SectionRow>

      <SectionRow>
        <Section id="benchmark-heading" title={t("benchmark-comparison")}>
          <PortfolioBenchmarkChart
            portfolioId={null}
            period={period}
            memberKeys={memberKeys}
          />
        </Section>
        {summary ? (
          <PortfolioReturns
            summary={summary}
            metrics={metrics}
            periodLabel={periodLabel}
          />
        ) : null}
      </SectionRow>

      {/* Each renders nothing until a portfolio has a sale. */}
      <PortfolioRealizedGains portfolioId={null} memberKeys={memberKeys} />
      <PortfolioClosedPositions portfolioId={null} memberKeys={memberKeys} />
    </div>
  );
};

export default Portfolio;
