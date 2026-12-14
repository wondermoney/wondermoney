"use client";

import { Download, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { DateRange } from "react-day-picker";

import AccountTransactionAddModal from "@/components/account/AccountTransactionAddModal";
import AccountTransactionImportModal from "@/components/account/AccountTransactionImportModal";
import TransactionsTable from "@/components/account/AccountTransactionsTable";
import { FirstTransactionsActions } from "@/components/account/FirstTransactionsActions";
import ProjectedTransactions from "@/components/account/ProjectedTransactions";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import {
  canEditAccount,
  readOnlyAccountKeys,
} from "@/lib/account/account-access";
import type { GetAccountResponse } from "@/lib/api/account/useAccount";
import useAccount from "@/lib/api/account/useAccount";
import type { GetAccountForecastResponse } from "@/lib/api/account/useAccountForecast";
import useAccountForecast from "@/lib/api/account/useAccountForecast";
import useAccounts from "@/lib/api/account/useAccounts";
import {
  type GetAccountTransactionsResponse,
  useInfiniteAccountTransactions,
} from "@/lib/api/account/useAccountTransactions";
import type { GetConfigsResponse } from "@/lib/api/configs/useConfigs";
import useConfigs from "@/lib/api/configs/useConfigs";
import { serverSeed } from "@/lib/query/server-seed";
import { useHydrated } from "@/lib/utils/useHydrated";

interface AccountTransactionsClientProps {
  accountId: number;
  showUnreviewedOnly: boolean;
  serverRenderedAt: number;
  initialAccountData: GetAccountResponse;
  initialTransactionsData: GetAccountTransactionsResponse;
  initialConfigsData: GetConfigsResponse;
  initialForecastData: GetAccountForecastResponse;
  hasAnyTransactions: boolean;
  defaultDateRange: { from: Date; to: Date };
}

export default function AccountTransactionsClient({
  accountId,
  showUnreviewedOnly,
  serverRenderedAt,
  initialAccountData,
  initialTransactionsData,
  initialConfigsData,
  initialForecastData,
  hasAnyTransactions,
  defaultDateRange,
}: AccountTransactionsClientProps) {
  const hydrated = useHydrated();
  const t = useTranslations();

  const { data: accountsData, isLoading: isLoadingAccountsData } = useAccount(
    accountId,
    serverSeed(initialAccountData, serverRenderedAt),
  );
  const { data: accountsListData, isLoading: isLoadingAccountsList } =
    useAccounts();
  const transactionAccount = accountsListData?.accounts.find(
    (account) => account.accountKey === accountId,
  );

  const [isAddManualTransactionModalOpen, setIsAddManualTransactionOpen] =
    useState(false);
  const openAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(true);
  };
  const closeAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(false);
  };

  const [isImportTransactionModalOpen, setIsImportTransactionModalOpen] =
    useState(false);
  const openImportTransactionModal = () => {
    setIsImportTransactionModalOpen(true);
  };
  const closeImportTransactionModal = () => {
    setIsImportTransactionModalOpen(false);
  };

  const [hasUsedDateFilter, setHasUsedDateFilter] = useState(false);
  const [transactionDateRange, setTransactionDateRange] = useState<
    DateRange | undefined
  >({ from: defaultDateRange.from, to: defaultDateRange.to });
  const handleDateRangeChange = (dateRange?: DateRange) => {
    setTransactionDateRange(dateRange);
    setHasUsedDateFilter(true);
  };

  /*
   * The table's type and category filters, lifted so they reach the endpoint.
   *
   * Filtering in the browser over the loaded rows would be wrong: this endpoint caps at `limit`
   * (default 100), so filtering one account's year by category would filter whichever 100 rows
   * came back. No account
   * filter here: the page already scopes to one account and hides that control.
   */
  const [tableFilters, setTableFilters] = useState<{
    categoryKeys: string[];
    needsReview: boolean;
    tagKeys: string[];
    transactionTypes: string[];
  }>({
    categoryKeys: [],
    needsReview: false,
    tagKeys: [],
    transactionTypes: [],
  });

  const handleTableFiltersChange = useCallback(
    (next: {
      categoryKeys: string[];
      needsReview: boolean;
      tagKeys: string[];
      transactionTypes: string[];
    }) => {
      // The table re-reports from an effect, so bail when nothing moved or this loops.
      setTableFilters((current) =>
        current.needsReview === next.needsReview &&
        current.categoryKeys.join() === next.categoryKeys.join() &&
        current.tagKeys.join() === next.tagKeys.join() &&
        current.transactionTypes.join() === next.transactionTypes.join()
          ? current
          : next,
      );
    },
    [],
  );

  const hasTableFilters =
    tableFilters.categoryKeys.length > 0 ||
    tableFilters.tagKeys.length > 0 ||
    tableFilters.transactionTypes.length > 0 ||
    tableFilters.needsReview;

  // A page at a time (the endpoint answers 100 rows); the table's footer loads the next.
  const {
    data: transactionsData,
    isLoading: isLoadingTransactions,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteAccountTransactions(
    {
      accountId: accountId,
      unreviewedOnly: showUnreviewedOnly || tableFilters.needsReview,
      fromDate: transactionDateRange?.from,
      toDate: transactionDateRange?.to,
      categoryKeys: tableFilters.categoryKeys,
      tagKeys: tableFilters.tagKeys,
      transactionTypes: tableFilters.transactionTypes,
    },
    {
      enabled: !!accountId && !Number.isNaN(accountId),
      // A table filter or custom date range makes this a different query key, and the server
      // payload describes the *unfiltered* default-window set. Seeding it would count as fresh
      // for the global 60s staleTime, so no fetch would fire and the filter would silently do
      // nothing — the same trap the all-accounts page's date range hit.
      ...serverSeed(
        hasTableFilters || hasUsedDateFilter
          ? undefined
          : initialTransactionsData,
        serverRenderedAt,
      ),
    },
  );

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs(
    serverSeed(initialConfigsData, serverRenderedAt),
  );

  const { data: forecastData } = useAccountForecast(
    { accountKeys: [accountId], days: 30 },
    {
      enabled: !!accountId && !Number.isNaN(accountId),
      ...serverSeed(initialForecastData, serverRenderedAt),
    },
  );
  const accountForecast =
    forecastData?.accounts.find((series) => series.accountKey === accountId) ??
    null;

  const isLoading =
    isLoadingTransactions ||
    isLoadingConfigs ||
    isLoadingAccountsData ||
    isLoadingAccountsList;

  const accountName = accountsData?.account.accountName;
  // The detail's own access, so a view-only account's page offers no add, import or edits.
  const canEdit = canEditAccount(accountsData?.account);

  const renderTransactionActions = ({
    addVariant,
  }: { addVariant?: "default" | "outline" } = {}) =>
    transactionAccount && canEdit ? (
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <AccountTransactionImportModal
          isOpen={isImportTransactionModalOpen}
          setOpen={(open) => {
            if (!open) {
              closeImportTransactionModal();
            } else {
              openImportTransactionModal();
            }
          }}
          accounts={[transactionAccount]}
          trigger={
            <ToolbarAction
              variant="outline"
              label={t("import-transactions")}
              icon={<Download className="size-4" />}
            />
          }
        />
        <AccountTransactionAddModal
          isOpen={isAddManualTransactionModalOpen}
          setOpen={(open) => {
            if (!open) {
              closeAddManualTransactionModal();
            } else {
              openAddManualTransactionModal();
            }
          }}
          accounts={[transactionAccount]}
          trigger={
            <ToolbarAction
              variant={addVariant}
              label={t("add-transaction")}
              icon={<Plus className="size-4" />}
            />
          }
        />
      </div>
    ) : null;

  if (!hydrated || isLoading) {
    return <Spinner />;
  }

  const noTransactions =
    !isLoadingTransactions &&
    transactionsData?.transactions &&
    transactionsData.transactions.length === 0;
  const showTransactionsEmptyState =
    noTransactions &&
    !hasUsedDateFilter &&
    !showUnreviewedOnly &&
    !hasAnyTransactions;

  if (showTransactionsEmptyState) {
    return (
      <div className="flex flex-col gap-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-foreground text-xl font-semibold tracking-tight sm:text-2xl lg:text-3xl">
              {t("transactions")}
            </h1>
            {accountName && (
              <p className="text-muted-foreground mt-0.5 text-sm">
                {accountName}
              </p>
            )}
          </div>
          {renderTransactionActions({ addVariant: "outline" })}
        </div>

        {/* Empty content */}
        <div className="border-border bg-card rounded-lg border px-6 py-16 text-center">
          <h2 className="text-foreground text-base font-medium">
            {t("empty-transactions")}
          </h2>
          <p className="text-muted-foreground mx-auto mt-1.5 max-w-sm text-sm">
            {t("empty-transactions-description")}
          </p>
          {canEdit && transactionAccount ? (
            <FirstTransactionsActions
              className="mt-4"
              onAdd={openAddManualTransactionModal}
              onImport={openImportTransactionModal}
            />
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-8">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-foreground text-xl font-semibold tracking-tight sm:text-2xl lg:text-3xl">
            {t("transactions")}
          </h1>
          {accountName && (
            <p className="text-muted-foreground mt-0.5 text-sm">
              {accountName}
            </p>
          )}
        </div>
        {renderTransactionActions()}
      </div>

      {/* Transactions ledger, as on the all-accounts page */}
      <section aria-label={t("all-transactions")}>
        <div className="flex flex-col gap-4">
          <ProjectedTransactions
            occurrences={accountForecast?.projected ?? []}
            installments={accountForecast?.projectedInstallments ?? []}
          />
          <TransactionsTable
            layout="ledger"
            transactions={transactionsData?.transactions ?? []}
            categories={configsData?.categories ?? []}
            transactionTypeChoices={configsData?.transactionTypes.map(
              (type) => type.name,
            )}
            showUnreviewedOnly={showUnreviewedOnly}
            transactionDateRange={transactionDateRange}
            setTransactionDateRange={handleDateRangeChange}
            withAccountFilter={false}
            readOnlyAccountKeys={readOnlyAccountKeys(
              accountsData ? [accountsData.account] : [],
            )}
            serverTotal={transactionsData?.total}
            paginationBoundsKnown={!hasNextPage}
            paginationDataReady={transactionsData !== undefined}
            footerActions={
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
            onServerFiltersChange={handleTableFiltersChange}
          />
        </div>
      </section>
    </div>
  );
}
