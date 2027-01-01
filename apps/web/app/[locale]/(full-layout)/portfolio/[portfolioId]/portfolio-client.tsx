"use client";

import { keepPreviousData } from "@tanstack/react-query";
import { Plus, Settings } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { WritersOnly } from "@/components/household/WritersOnly";
import {
  PageActionsMenu,
  useImportTransactionsAction,
  useTimeframeOptions,
} from "@/components/layout/PageActionsMenu";
import PortfolioAllocationEmptyState from "@/components/portfolio/PortfolioAllocationEmptyState";
import PortfolioAllocationGuidance from "@/components/portfolio/PortfolioAllocationGuidance";
import PortfolioBenchmarkChart from "@/components/portfolio/PortfolioBenchmarkChart";
import PortfolioClosedPositions from "@/components/portfolio/PortfolioClosedPositions";
import PortfolioDashboardSummary from "@/components/portfolio/PortfolioDashboardSummary";
import PortfolioDividendIncome from "@/components/portfolio/PortfolioDividendIncome";
import PortfolioHistoryStatusBanner from "@/components/portfolio/PortfolioHistoryStatusBanner";
import PortfolioPerformanceChart from "@/components/portfolio/PortfolioPerformanceChart";
import PortfolioPositions from "@/components/portfolio/PortfolioPositions";
import PortfolioRealizedGains from "@/components/portfolio/PortfolioRealizedGains";
import PortfolioReturns from "@/components/portfolio/PortfolioReturns";
import PortfolioSettingsModal from "@/components/portfolio/PortfolioSettingsModal";
import PortfolioTargetAllocation from "@/components/portfolio/PortfolioTargetAllocation";
import PortfolioTargetAllocationEditor from "@/components/portfolio/PortfolioTargetAllocationEditor";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import PortfolioTransactionImportModal from "@/components/portfolio/PortfolioTransactionImportModal";
import PortfolioUnclassifiedHoldingsBanner from "@/components/portfolio/PortfolioUnclassifiedHoldingsBanner";
import { Button } from "@/components/ui/button";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { Section, SectionRow } from "@/components/ui/RuledSection";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import useDeletePortfolio from "@/lib/api/portfolio/useDeletePortfolio";
import type { GetPortfolioResponse } from "@/lib/api/portfolio/usePortfolio";
import usePortfolio from "@/lib/api/portfolio/usePortfolio";
import usePortfolioAllocation from "@/lib/api/portfolio/usePortfolioAllocation";
import {
  type Period,
  usePortfolioDashboard,
} from "@/lib/api/portfolio/usePortfolioDashboard";
import usePortfolioHistoryStatus from "@/lib/api/portfolio/usePortfolioHistoryStatus";
import usePortfolioHoldings from "@/lib/api/portfolio/usePortfolioHoldings";
import useRefreshAfterHistoryBuild from "@/lib/api/portfolio/useRefreshAfterHistoryBuild";
import useUpdatePortfolio from "@/lib/api/portfolio/useUpdatePortfolio";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { getPortfolioImportTransactionsHref } from "@/lib/portfolio/portfolio-modal-transition";
import { serverSeed } from "@/lib/query/server-seed";

interface PortfolioClientProps {
  portfolioId: number;
  serverRenderedAt: number;
  initialPortfolioData: GetPortfolioResponse;
}

export default function PortfolioClient({
  portfolioId,
  serverRenderedAt,
  initialPortfolioData,
}: PortfolioClientProps) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const { canWrite } = useHouseholdWriteAccess();
  const timeframes = useTimeframeOptions();
  const [period, setPeriod] = useState<Period>("YTD");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isTargetEditorOpen, setIsTargetEditorOpen] = useState(false);
  const [isAddTransactionOpen, setIsAddTransactionOpen] = useState(false);
  const [isImportTransactionOpen, setIsImportTransactionOpen] = useState(false);
  const importAction = useImportTransactionsAction(() =>
    setIsImportTransactionOpen(true),
  );

  const { data: portfolioData, isLoading: isLoadingPortfolioData } =
    usePortfolio(portfolioId, {
      enabled: !!portfolioId,
      ...serverSeed(initialPortfolioData, serverRenderedAt),
    });

  const { data: dashboardData, isLoading: isLoadingDashboard } =
    usePortfolioDashboard(portfolioId, period, {
      enabled: !!portfolioId,
      // Changing the period keeps the page on screen until the new figures arrive.
      placeholderData: keepPreviousData,
    });

  const { data: allocationData } = usePortfolioAllocation(portfolioId);

  const updatePortfolio = useUpdatePortfolio();
  const deletePortfolio = useDeletePortfolio();

  const handleApplyPreset = async (targets: Record<string, number>) => {
    try {
      await updatePortfolio.mutateAsync({
        portfolioId,
        targetAllocation: targets,
      });
      toast.success(t("save"));
    } catch {
      toast.error(t("server-error"));
    }
  };

  const {
    data: holdingsData,
    error: holdingsError,
    isLoading: isLoadingHoldings,
    refetch: refetchHoldings,
  } = usePortfolioHoldings(String(portfolioId), {
    enabled: !!portfolioId,
  });

  const { data: historyStatus } = usePortfolioHistoryStatus(portfolioId, {
    enabled: !!portfolioId,
  });
  useRefreshAfterHistoryBuild(historyStatus?.status);

  if (isLoadingPortfolioData || isLoadingDashboard) {
    return <Spinner />;
  }

  if (!portfolioData) {
    return <span>{t("portfolio-not-found")}</span>;
  }

  const hasNoHoldings =
    !isLoadingHoldings &&
    holdingsData?.holdings !== undefined &&
    holdingsData.holdings.length === 0;

  const periodLabel =
    timeframes.find((option) => option.value === period)?.label ?? "";
  const summary = dashboardData?.summary;
  const menuActions = [
    importAction,
    {
      icon: Settings,
      label: t("portfolio-settings"),
      onSelect: () => setIsSettingsOpen(true),
    },
  ];

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      {/* Same header shell as the account and goal detail pages. No `value`: the
          lead below it is the portfolio's figure. */}
      <ObjectHeader
        backHref="/portfolio"
        backLabel={t("portfolio")}
        title={portfolioData.portfolio.name}
        actions={
          <>
            {/* With no period to choose the menu is only for writers, so its place is kept for them. */}
            {hasNoHoldings ? (
              <WritersOnly>
                <PageActionsMenu actions={menuActions} />
              </WritersOnly>
            ) : (
              <PageActionsMenu
                actions={canWrite ? menuActions : []}
                timeframe={{
                  options: timeframes,
                  value: period,
                  onChange: setPeriod,
                }}
              />
            )}
            <WritersOnly formOpen={isAddTransactionOpen}>
              <PortfolioTransactionAddModal
                isOpen={isAddTransactionOpen}
                setOpen={setIsAddTransactionOpen}
                defaultPortfolioId={String(portfolioId)}
                importHref={`/${locale}${getPortfolioImportTransactionsHref(String(portfolioId))}`}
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

      {/* Settings Modal */}
      <PortfolioSettingsModal
        isOpen={isSettingsOpen}
        closeModal={() => setIsSettingsOpen(false)}
        portfolio={portfolioData.portfolio}
        deleting={deletePortfolio.isPending}
        onDelete={async () => {
          await deletePortfolio.mutateAsync(portfolioId);
          router.replace("/portfolio");
        }}
      />

      <PortfolioTransactionImportModal
        isOpen={isImportTransactionOpen}
        setOpen={setIsImportTransactionOpen}
        defaultPortfolioId={String(portfolioId)}
        trigger={null}
      />

      {/* Empty state when no transactions/holdings */}
      {hasNoHoldings && (
        <div className="border-border bg-card flex flex-col items-center justify-center gap-4 rounded-lg border border-dashed py-20 text-center">
          <div className="flex flex-col items-center gap-2">
            <h2 className="text-foreground text-base font-semibold">
              {t("portfolio-empty-state-title")}
            </h2>
            <p className="text-muted-foreground max-w-sm text-sm">
              {t("portfolio-empty-state-description")}
            </p>
          </div>
        </div>
      )}

      <PortfolioHistoryStatusBanner status={historyStatus} />

      {/* Dashboard content — hidden when no holdings yet */}
      {!hasNoHoldings && (
        <>
          {summary ? (
            <PortfolioDashboardSummary
              summary={summary}
              chart={
                <section aria-label={t("performance")}>
                  <PortfolioPerformanceChart
                    portfolioId={portfolioId}
                    period={period}
                    currency={summary.currency}
                  />
                </section>
              }
            />
          ) : null}

          <PortfolioPositions
            portfolioId={portfolioId}
            holdings={holdingsData?.holdings}
            isLoading={isLoadingHoldings}
            error={holdingsError}
            onRetry={() => void refetchHoldings()}
            period={period}
            periodLabel={periodLabel}
          />

          <SectionRow>
            <Section id="benchmark-heading" title={t("benchmark-comparison")}>
              <PortfolioBenchmarkChart
                portfolioId={portfolioId}
                period={period}
              />
            </Section>
            {summary ? (
              <PortfolioReturns summary={summary} periodLabel={periodLabel} />
            ) : null}
          </SectionRow>

          {/* Target Allocation */}
          <PortfolioUnclassifiedHoldingsBanner
            holdings={allocationData?.unclassifiedHoldings}
          />

          {portfolioData?.portfolio.targetAllocation ? (
            <section className="border-border min-w-0 border-t pt-6 sm:pt-8">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-foreground text-lg font-semibold tracking-tight">
                  {t("target-allocation")}
                </h2>
                <WritersOnly>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsTargetEditorOpen(true)}
                  >
                    {t("edit")}
                  </Button>
                </WritersOnly>
              </div>
              <PortfolioTargetAllocation
                driftRows={allocationData?.driftRows}
              />
              <PortfolioAllocationGuidance
                driftRows={allocationData?.driftRows}
              />
            </section>
          ) : (
            allocationData?.byAssetClass &&
            allocationData.byAssetClass.length > 0 && (
              <WritersOnly>
                <PortfolioAllocationEmptyState
                  onApplyPreset={handleApplyPreset}
                  onCustomize={() => setIsTargetEditorOpen(true)}
                />
              </WritersOnly>
            )
          )}

          <PortfolioTargetAllocationEditor
            isOpen={isTargetEditorOpen}
            closeModal={() => setIsTargetEditorOpen(false)}
            portfolioId={portfolioId}
            currentAssetClasses={(allocationData?.byAssetClass ?? []).map(
              (a) => a.type,
            )}
            currentTargets={portfolioData?.portfolio.targetAllocation}
          />

          <PortfolioDividendIncome
            portfolioId={portfolioId}
            currency={summary?.currency}
            holdings={holdingsData?.holdings}
          />
        </>
      )}

      {/* Sales and closed positions stay visible after everything is sold,
          when the holdings above are empty. Each renders nothing until the
          portfolio has a sale. */}
      <PortfolioRealizedGains portfolioId={portfolioId} />
      <PortfolioClosedPositions portfolioId={portfolioId} />
    </div>
  );
}
