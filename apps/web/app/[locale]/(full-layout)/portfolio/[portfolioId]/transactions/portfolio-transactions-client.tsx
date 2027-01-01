"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { DateRange } from "react-day-picker";

import { WritersOnly } from "@/components/household/WritersOnly";
import { ImportTransactionsMenu } from "@/components/layout/PageActionsMenu";
import { PageHeader } from "@/components/layout/PageHeader";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import PortfolioTransactionImportModal from "@/components/portfolio/PortfolioTransactionImportModal";
import PortfolioTransactionsEmptyState from "@/components/portfolio/PortfolioTransactionsEmptyState";
import PortfolioTransactionsOtherDates from "@/components/portfolio/PortfolioTransactionsOtherDates";
import PortfolioTransactionsTable from "@/components/portfolio/PortfolioTransactionsTable";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import type { GetPortfolioTransactionsResponse } from "@/lib/api/portfolio/usePortfolioTransactions";
import usePortfolioTransactions from "@/lib/api/portfolio/usePortfolioTransactions";
import { useWriterForm } from "@/lib/household/useStaysOpen";
import { createPortfolioImportHandoff } from "@/lib/portfolio/portfolio-modal-transition";
import { serverSeed } from "@/lib/query/server-seed";

interface PortfolioTransactionsClientProps {
  portfolioId: string;
  serverRenderedAt: number;
  initialPortfolioTransactionsData: GetPortfolioTransactionsResponse;
  hasAnyTransactions: boolean;
  defaultDateRange: { from: Date; to: Date };
  initialImportOpen?: boolean;
}

export default function PortfolioTransactionsClient({
  portfolioId,
  serverRenderedAt,
  initialPortfolioTransactionsData,
  hasAnyTransactions,
  defaultDateRange,
  initialImportOpen = false,
}: PortfolioTransactionsClientProps) {
  const t = useTranslations();

  const [isAddManualTransactionModalOpen, setIsAddManualTransactionOpen] =
    useState(false);
  const openAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(true);
  };

  const [isImportTransactionModalOpen, setImportTransactionModalOpen] =
    useState(initialImportOpen);

  // Table stuff
  // We track this to distinguish between the user filtering the table and the initial load
  const showImport = useWriterForm(isImportTransactionModalOpen);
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

  const {
    data: portfolioTransactionsData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: isLoadingPortfolioTransactions,
    error,
    refetch,
  } = usePortfolioTransactions(
    {
      portfolioId: portfolioId,
      fromDate: transactionDateRange?.from,
      toDate: transactionDateRange?.to,
      assetIds: tickerFilter.map(Number),
      types: typeFilter,
      portfolioIds: portfolioFilter.map(Number),
    },
    // Only seed the query the server rendered: the default range with no ticker. Another range
    // or a ticker is a new key, and seeding it would count the server's rows as fresh (per the
    // global staleTime) and never fetch the ones asked for.
    serverSeed(
      hasUsedDateFilter ||
        tickerFilter.length > 0 ||
        typeFilter.length > 0 ||
        portfolioFilter.length > 0
        ? undefined
        : initialPortfolioTransactionsData,
      serverRenderedAt,
    ),
  );

  const noTransactions =
    !isLoadingPortfolioTransactions &&
    portfolioTransactionsData?.transactions &&
    portfolioTransactionsData.transactions.length === 0;
  const noFilters =
    tickerFilter.length === 0 &&
    typeFilter.length === 0 &&
    portfolioFilter.length === 0;
  // The list names every asset ever traded, whatever its dates, so it knows of trades imported or
  // deleted after the server rendered the page. An API older than that list leaves the server's word.
  const hasTrades = portfolioTransactionsData?.assets
    ? portfolioTransactionsData.assets.length > 0
    : hasAnyTransactions;
  const showTransactionsEmptyState =
    noTransactions && !hasUsedDateFilter && noFilters && !hasTrades;
  const showOtherDates =
    noTransactions &&
    noFilters &&
    hasTrades &&
    (transactionDateRange?.from ?? transactionDateRange?.to) !== undefined;

  // One header for both pages: the dialogs in it stay open, and keep what they say, when the first
  // trades come in and the list takes the empty page's place.
  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <PageHeader
        title={t("transactions")}
        description={
          showTransactionsEmptyState
            ? t("portfolio-transactions-empty-description")
            : undefined
        }
        actions={
          <WritersOnly
            formOpen={
              isAddManualTransactionModalOpen || isImportTransactionModalOpen
            }
          >
            {showTransactionsEmptyState ? null : (
              <ImportTransactionsMenu
                onImport={() => setImportTransactionModalOpen(true)}
              />
            )}
            <PortfolioTransactionAddModal
              isOpen={isAddManualTransactionModalOpen}
              setOpen={setIsAddManualTransactionOpen}
              trigger={
                showTransactionsEmptyState ? null : (
                  <ToolbarAction
                    label={t("add-transaction")}
                    icon={<Plus aria-hidden />}
                  />
                )
              }
              defaultPortfolioId={portfolioId}
              onImportTransactions={createPortfolioImportHandoff(
                setIsAddManualTransactionOpen,
                setImportTransactionModalOpen,
              )}
            />
            <PortfolioTransactionImportModal
              trigger={null}
              defaultPortfolioId={portfolioId}
              isOpen={showImport}
              setOpen={setImportTransactionModalOpen}
            />
          </WritersOnly>
        }
      />
      {showTransactionsEmptyState ? (
        <PortfolioTransactionsEmptyState
          onAddTransaction={openAddManualTransactionModal}
        />
      ) : (
        <section aria-label={t("all-transactions")} className="min-w-0">
          <PortfolioTransactionsTable
            transactions={portfolioTransactionsData?.transactions ?? []}
            serverTotal={portfolioTransactionsData?.total}
            paginationBoundsKnown={!hasNextPage}
            withPortfolioFilter={false}
            tickerFilter={tickerFilter}
            onTickerFilterChange={setTickerFilter}
            tickerChoices={
              portfolioTransactionsData?.assets ??
              initialPortfolioTransactionsData.assets
            }
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            portfolioFilter={portfolioFilter}
            onPortfolioFilterChange={setPortfolioFilter}
            transactionDateRange={transactionDateRange}
            setTransactionDateRange={handleDateRangeChange}
            bodyPlaceholder={
              isLoadingPortfolioTransactions ? (
                <Spinner>{t("loading")}</Spinner>
              ) : !portfolioTransactionsData && error ? (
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
        </section>
      )}
    </div>
  );
}
