"use client";

import { Download, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { DateRange } from "react-day-picker";

import PortfolioCreateDialog from "@/components/portfolio/PortfolioCreateDialog";
import PortfolioTransactionAddModal from "@/components/portfolio/PortfolioTransactionAddModal";
import PortfolioTransactionImportModal from "@/components/portfolio/PortfolioTransactionImportModal";
import PortfolioTransactionsEmptyState from "@/components/portfolio/PortfolioTransactionsEmptyState";
import PortfolioTransactionsTable from "@/components/portfolio/PortfolioTransactionsTable";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Spinner } from "@/components/ui/Spinner";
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
    setTransactionDateRange(dateRange);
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
  const showTransactionsEmptyState =
    noTransactions &&
    !hasUsedDateFilter &&
    tickerFilter.length === 0 &&
    typeFilter.length === 0 &&
    portfolioFilter.length === 0 &&
    !hasAnyTransactions;

  if (isLoadingPortfoliosData) {
    return <Spinner />;
  }

  if (noPortfolios) {
    return (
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
        <PortfolioTransactionAddModal
          isOpen={isAddManualTransactionModalOpen}
          setOpen={setIsAddManualTransactionOpen}
          defaultPortfolioId={lastCreatedPortfolioId}
          trigger={null}
        />
      </>
    );
  }

  if (showTransactionsEmptyState) {
    return (
      <>
        <PortfolioTransactionsEmptyState
          onAddTransaction={openAddManualTransactionModal}
        />
        <PortfolioTransactionAddModal
          isOpen={isAddManualTransactionModalOpen}
          setOpen={setIsAddManualTransactionOpen}
          defaultPortfolioId={lastCreatedPortfolioId}
          trigger={null}
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:items-start">
        <h1 className="text-foreground text-2xl font-semibold tracking-tight lg:text-3xl">
          {t("transactions")}
        </h1>
        <div className="flex items-center gap-2">
          <PortfolioTransactionImportModal
            isOpen={isImportTransactionModalOpen}
            setOpen={setImportTransactionModalOpen}
            defaultPortfolioId={portfoliosData?.portfolios[0].portfolioKey.toString()}
            trigger={
              <Button
                variant="outline"
                aria-label={t("import-transactions")}
                title={t("import-transactions")}
                className="size-11 p-0 sm:h-10 sm:w-auto sm:px-4"
              >
                <Download className="size-4" />
                <span className="hidden sm:inline">
                  {t("import-transactions")}
                </span>
              </Button>
            }
          />
          <PortfolioTransactionAddModal
            isOpen={isAddManualTransactionModalOpen}
            setOpen={setIsAddManualTransactionOpen}
            trigger={
              <Button
                aria-label={t("add-transaction")}
                className="gap-2 max-sm:size-11 max-sm:p-0"
              >
                <Plus className="size-4" />

                <span className="sr-only sm:not-sr-only">
                  {t("add-transaction")}
                </span>
              </Button>
            }
          />
        </div>
      </div>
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
    </div>
  );
}
