"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { DateRange } from "react-day-picker";

import { WritersOnly } from "@/components/household/WritersOnly";
import { ImportTransactionsMenu } from "@/components/layout/PageActionsMenu";
import { PageHeader } from "@/components/layout/PageHeader";
import PortfolioCreateDialog from "@/components/portfolio/PortfolioCreateDialog";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import PortfolioTransactionImportModal from "@/components/portfolio/PortfolioTransactionImportModal";
import PortfolioTransactionsEmptyState from "@/components/portfolio/PortfolioTransactionsEmptyState";
import PortfolioTransactionsOtherDates from "@/components/portfolio/PortfolioTransactionsOtherDates";
import PortfolioTransactionsTable from "@/components/portfolio/PortfolioTransactionsTable";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import type { GetPortfoliosResponse } from "@/lib/api/portfolio/usePortfolios";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import type { GetPortfoliosTransactionsResponse } from "@/lib/api/portfolio/usePortfoliosTransactions";
import usePortfoliosTransactions from "@/lib/api/portfolio/usePortfoliosTransactions";
import { serverSeed } from "@/lib/query/server-seed";

interface PortfolioTransactionsClientProps {
  serverRenderedAt: number;
  initialPortfoliosData: GetPortfoliosResponse;
  initialPortfoliosTransactionsData: GetPortfoliosTransactionsResponse;
  hasAnyTransactions: boolean;
  defaultDateRange: { from: Date; to: Date };
}

export default function PortfolioTransactionsClient({
  serverRenderedAt,
  initialPortfoliosData,
  initialPortfoliosTransactionsData,
  hasAnyTransactions,
  defaultDateRange,
}: PortfolioTransactionsClientProps) {
  const t = useTranslations();

  // Add portfolio modal
  const [isCreatePortfolioModalOpen, setIsCreatePortfolioModalOpen] =
    useState(false);
  const openPortfolioCreateModal = () => {
    setIsCreatePortfolioModalOpen(true);
  };

  // Import transaction modal
  const [isImportTransactionModalOpen, setImportTransactionModalOpen] =
    useState(false);

  // Add manual transaction modal
  const [isAddManualTransactionModalOpen, setIsAddManualTransactionOpen] =
    useState(false);
  const openAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(true);
  };

  // Track newly created portfolio to auto-select in transaction modal
  const [lastCreatedPortfolioId, setLastCreatedPortfolioId] = useState<
    string | undefined
  >();

  // Table stuff
  // We track this to distinguish between the user filtering the table and the initial load
  const [hasUsedDateFilter, setHasUsedDateFilter] = useState(false);
  const [transactionDateRange, setTransactionDateRange] = useState<
    DateRange | undefined
  >({ from: defaultDateRange.from, to: defaultDateRange.to });
  const handleDateRangeChange = (dateRange?: DateRange) => {
    // No dates is every date: the picker stays on screen to choose some again.
    setTransactionDateRange(dateRange ?? { from: undefined });
    setHasUsedDateFilter(true);
  };
  // Filtered by the API, so a choice reaches trades not loaded yet.
  const [tickerFilter, setTickerFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [portfolioFilter, setPortfolioFilter] = useState<string[]>([]);

  const { data: portfoliosData, isLoading: isLoadingPortfoliosData } =
    usePortfolios(serverSeed(initialPortfoliosData, serverRenderedAt));

  const hasPortfolios = Boolean(
    portfoliosData?.portfolios && portfoliosData.portfolios.length > 0,
  );
  const {
    data: portfoliosTransactionsData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: isLoadingPortfoliosTransactions,
    error,
    refetch,
  } = usePortfoliosTransactions(
    {
      fromDate: transactionDateRange?.from,
      toDate: transactionDateRange?.to,
      assetIds: tickerFilter.map(Number),
      types: typeFilter,
      portfolioIds: portfolioFilter.map(Number),
    },
    {
      enabled: hasPortfolios,
      // Only seed with the SSR-fetched data for the query the server rendered:
      // the default range with no ticker. Another range or a ticker is a new
      // key, and seeding it would count the server's rows as fresh (per the
      // global staleTime) and never fetch the ones asked for.
      ...serverSeed(
        hasUsedDateFilter ||
          tickerFilter.length > 0 ||
          typeFilter.length > 0 ||
          portfolioFilter.length > 0
          ? undefined
          : initialPortfoliosTransactionsData,
        serverRenderedAt,
      ),
    },
  );

  const portfolioChoices = useMemo(
    () =>
      portfoliosData?.portfolios.map((portfolio) => ({
        portfolioKey: portfolio.portfolioKey,
        name: portfolio.name,
      })),
    [portfoliosData],
  );

  const noPortfolios =
    !isLoadingPortfoliosData &&
    portfoliosData?.portfolios &&
    portfoliosData.portfolios.length === 0;

  const noTransactions =
    !isLoadingPortfoliosTransactions &&
    portfoliosTransactionsData?.transactions &&
    portfoliosTransactionsData.transactions.length === 0;
  const noFilters =
    tickerFilter.length === 0 &&
    typeFilter.length === 0 &&
    portfolioFilter.length === 0;
  // The list names every asset ever traded, whatever its dates, so it knows of trades imported or
  // deleted after the server rendered the page. An API older than that list leaves the server's word.
  const hasTrades = portfoliosTransactionsData?.assets
    ? portfoliosTransactionsData.assets.length > 0
    : hasAnyTransactions;
  const showTransactionsEmptyState =
    noTransactions && !hasUsedDateFilter && noFilters && !hasTrades;
  const showOtherDates =
    noTransactions &&
    noFilters &&
    hasTrades &&
    (transactionDateRange?.from ?? transactionDateRange?.to) !== undefined;

  if (isLoadingPortfoliosData) {
    return <Spinner />;
  }

  const showEmptyPage = noPortfolios || showTransactionsEmptyState;

  // One header for every state of the page: the dialogs in it stay open, and keep what they say,
  // when the first trades come in and the list takes the empty page's place.
  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <PageHeader
        title={t("transactions")}
        description={
          noPortfolios
            ? t("portfolio-transactions-no-portfolio-description")
            : showTransactionsEmptyState
              ? t("portfolio-transactions-empty-description")
              : undefined
        }
        actions={
          <WritersOnly
            formOpen={
              isAddManualTransactionModalOpen || isImportTransactionModalOpen
            }
          >
            {showEmptyPage ? null : (
              <ImportTransactionsMenu
                onImport={() => setImportTransactionModalOpen(true)}
              />
            )}
            <PortfolioTransactionImportModal
              isOpen={isImportTransactionModalOpen}
              setOpen={setImportTransactionModalOpen}
              defaultPortfolioId={portfoliosData?.portfolios[0]?.portfolioKey.toString()}
              trigger={null}
            />
            <PortfolioTransactionAddModal
              isOpen={isAddManualTransactionModalOpen}
              setOpen={setIsAddManualTransactionOpen}
              defaultPortfolioId={lastCreatedPortfolioId}
              trigger={
                showEmptyPage ? null : (
                  <ToolbarAction
                    label={t("add-transaction")}
                    icon={<Plus aria-hidden />}
                  />
                )
              }
            />
          </WritersOnly>
        }
      />
      {noPortfolios ? (
        <>
          <PortfolioTransactionsEmptyState
            onAddTransaction={openPortfolioCreateModal}
            noPortfolios
          />
          <PortfolioCreateDialog
            isOpen={isCreatePortfolioModalOpen}
            setOpen={setIsCreatePortfolioModalOpen}
            showTrigger={false}
            onPortfolioCreated={(portfolioKey) => {
              setLastCreatedPortfolioId(portfolioKey.toString());
              openAddManualTransactionModal();
            }}
          />
        </>
      ) : showTransactionsEmptyState ? (
        <PortfolioTransactionsEmptyState
          onAddTransaction={openAddManualTransactionModal}
        />
      ) : (
        <PortfolioTransactionsTable
          transactions={portfoliosTransactionsData?.transactions ?? []}
          serverTotal={portfoliosTransactionsData?.total}
          paginationBoundsKnown={!hasNextPage}
          tickerFilter={tickerFilter}
          onTickerFilterChange={setTickerFilter}
          tickerChoices={
            portfoliosTransactionsData?.assets ??
            initialPortfoliosTransactionsData.assets
          }
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
          portfolioFilter={portfolioFilter}
          onPortfolioFilterChange={setPortfolioFilter}
          portfolioChoices={portfolioChoices}
          transactionDateRange={transactionDateRange}
          setTransactionDateRange={handleDateRangeChange}
          bodyPlaceholder={
            isLoadingPortfoliosTransactions ? (
              <Spinner>{t("loading")}</Spinner>
            ) : !portfoliosTransactionsData && error ? (
              <DataLoadError error={error} onRetry={() => void refetch()} />
            ) : showOtherDates ? (
              <PortfolioTransactionsOtherDates
                onShowAll={() => handleDateRangeChange(undefined)}
              />
            ) : undefined
          }
          footerActions={
            // Only when the API says there is another page.
            hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? t("loading") : t("load-more")}
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
