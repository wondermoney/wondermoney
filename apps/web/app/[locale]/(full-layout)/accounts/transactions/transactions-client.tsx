"use client";

import { UNCATEGORIZED } from "@wondermoney/shared/first-spending";
import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { DateRange } from "react-day-picker";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import AccountsFreshness from "@/components/account/AccountsFreshness";
import AccountsTransactionsEmptyState from "@/components/account/AccountsTransactionsEmptyState";
import AccountTransactionAddModal from "@/components/account/AccountTransactionAddModal";
import AccountTransactionImportModal from "@/components/account/AccountTransactionImportModal";
import TransactionsTable from "@/components/account/AccountTransactionsTable";
import { FirstSpendingInsight } from "@/components/account/FirstSpendingInsight";
import { TransactionsLead } from "@/components/account/TransactionsLead";
import { TransactionsReportScope } from "@/components/account/TransactionsReportScope";
import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { ImportTransactionsMenu } from "@/components/layout/PageActionsMenu";
import { PageHeader } from "@/components/layout/PageHeader";
import { AccountsTransactionsOnboarding } from "@/components/onboarding/AccountsTransactionsOnboarding";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { readOnlyAccountKeys } from "@/lib/account/account-access";
import { hasRealTransaction } from "@/lib/account/real-transactions";
import {
  reportScopeDays,
  reportScopeRange,
  type TransactionReportScope,
} from "@/lib/account/transaction-report-scope";
import { useMerchantFilter } from "@/lib/account/useMerchantFilter";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import { useTransactionFormAccounts } from "@/lib/account/useTransactionFormAccounts";
import type { GetAccountsResponse } from "@/lib/api/account/useAccounts";
import useAccounts from "@/lib/api/account/useAccounts";
import type {
  GetTransactionsResponse,
  TransactionListFilter,
} from "@/lib/api/account/useTransactions";
import useTransactions, {
  ANY_TRANSACTION_REQUEST,
  useInfiniteTransactions,
} from "@/lib/api/account/useTransactions";
import type { GetConfigsResponse } from "@/lib/api/configs/useConfigs";
import useConfigs from "@/lib/api/configs/useConfigs";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import { serverSeed } from "@/lib/query/server-seed";

interface AccountsTransactionsClientProps {
  serverRenderedAt: number;
  initialAccountsData: GetAccountsResponse;
  initialTransactionsData: GetTransactionsResponse;
  /**
   * One row of the household's transactions, whatever the date or filters
   * (`ANY_TRANSACTION_REQUEST`); absent when the server's request failed, and the client asks.
   */
  initialAnyTransactionsData?: GetTransactionsResponse;
  initialConfigsData: GetConfigsResponse;
  defaultDateRange: { from: Date; to: Date };
  /** The rows behind a report total, when a report linked here. */
  reportScope?: TransactionReportScope | null;
}

export default function AccountsTransactionsClient({
  serverRenderedAt,
  initialAccountsData,
  initialTransactionsData,
  initialAnyTransactionsData,
  initialConfigsData,
  defaultDateRange,
  reportScope = null,
}: AccountsTransactionsClientProps) {
  const t = useTranslations();
  const locale = useLocale();
  const spendingReview = reportScope?.categoryKeys[0] === UNCATEGORIZED;

  // Add account modal (when no transactions)
  const [accountAddModalIsOpen, setAccountAddModalIsOpen] = useState(false);
  const [accountAddSyncModalIsOpen, setAccountAddSyncModalIsOpen] =
    useState(false);
  const [accountAddOfflineModalIsOpen, setAccountAddOfflineModalIsOpen] =
    useState(false);
  const onAddSyncAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddSyncModalIsOpen(true);
  };
  const closeAccountAddSyncModal = () => {
    setAccountAddSyncModalIsOpen(false);
  };
  const onAddOfflineAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddOfflineModalIsOpen(true);
  };
  const closeAccountAddOfflineModal = () => {
    setAccountAddOfflineModalIsOpen(false);
  };
  // The new account opens on its own page, which offers its first transactions.
  const openCreatedAccount = useOpenCreatedAccount();

  // Add manual transaction modal
  const [isAddManualTransactionModalOpen, setIsAddManualTransactionOpen] =
    useState(false);
  const openAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(true);
  };

  // Import transaction modal
  const [isImportTransactionModalOpen, setIsImportTransactionModalOpen] =
    useState(false);
  const openImportTransactionModal = () => {
    setIsImportTransactionModalOpen(true);
  };

  // Table stuff
  // A report's range counts as a chosen one: an empty scope is a result, not a first visit.
  const [hasUsedDateFilter, setHasUsedDateFilter] = useState(
    reportScope !== null,
  );
  const [transactionDateRange, setTransactionDateRange] = useState<
    DateRange | undefined
  >(
    reportScope
      ? reportScopeDays(reportScope)
      : { from: defaultDateRange.from, to: defaultDateRange.to },
  );
  // The figure's own range, until the person picks another: whole days would add rows it left out.
  const [exactRange, setExactRange] = useState(
    reportScope ? reportScopeRange(reportScope) : undefined,
  );
  const handleDateRangeChange = (dateRange?: DateRange) => {
    setExactRange(undefined);
    setTransactionDateRange(dateRange);
    setHasUsedDateFilter(true);
  };

  const [showHiddenTransactions, setShowHiddenTransactions] = useState(false);

  // One member's (or Shared) rows, from the URL's `member`; a report's member filter arrives there.
  const { memberKeys } = useMemberFilter();

  // Part of a merchant's name, from the URL's `merchant`.
  const merchantFilter = useMerchantFilter();

  // True only while the visible query matches what the server rendered.
  const isServerRenderedQuery =
    !reportScope &&
    !memberKeys &&
    !merchantFilter.value &&
    !showHiddenTransactions &&
    transactionDateRange?.from?.getTime() === defaultDateRange.from.getTime() &&
    transactionDateRange?.to?.getTime() === defaultDateRange.to.getTime();

  const { data: accountsData, isLoading: isLoadingAccountsData } = useAccounts(
    serverSeed(initialAccountsData, serverRenderedAt),
  );

  /*
   * The table's own filters, lifted so they reach the endpoint.
   *
   * Filtering only the loaded rows would mean filtering a year by one category only filtered
   * whichever page had come back. The table owns the filter *UI* and its state; it reports
   * changes up here, and this is what turns them into a refetch.
   */
  const [tableFilters, setTableFilters] = useState<{
    accountKeys: string[];
    categoryKeys: string[];
    needsReview: boolean;
    tagKeys: string[];
    transactionTypes: string[];
  }>({
    accountKeys: [],
    categoryKeys: [],
    needsReview: false,
    tagKeys: [],
    transactionTypes: [],
  });

  const handleTableFiltersChange = useCallback(
    (next: {
      accountKeys: string[];
      categoryKeys: string[];
      needsReview: boolean;
      tagKeys: string[];
      transactionTypes: string[];
    }) => {
      // The table re-reports on every render of its effect, so bail when nothing moved —
      // otherwise this setState loops and the query key churns.
      setTableFilters((current) =>
        current.needsReview === next.needsReview &&
        current.accountKeys.join() === next.accountKeys.join() &&
        current.categoryKeys.join() === next.categoryKeys.join() &&
        current.tagKeys.join() === next.tagKeys.join() &&
        current.transactionTypes.join() === next.transactionTypes.join()
          ? current
          : next,
      );
    },
    [],
  );

  // Any active table filter makes this a different query from the one the server rendered.
  const hasTableFilters =
    tableFilters.accountKeys.length > 0 ||
    tableFilters.categoryKeys.length > 0 ||
    tableFilters.tagKeys.length > 0 ||
    tableFilters.transactionTypes.length > 0 ||
    tableFilters.needsReview;

  // The list's filters: the request below, and "select all matching" in the bulk bar.
  const listFilter: TransactionListFilter = {
    fromDate: transactionDateRange?.from,
    toDate: transactionDateRange?.to,
    ...(exactRange ? { exactRange } : {}),
    includeHidden: showHiddenTransactions,
    // The table's own filters narrow a report's; where the table has none, the report's apply.
    accountKeys:
      tableFilters.accountKeys.length > 0
        ? tableFilters.accountKeys
        : reportScope?.accountKeys,
    categoryKeys:
      tableFilters.categoryKeys.length > 0
        ? tableFilters.categoryKeys
        : reportScope?.categoryKeys,
    tagKeys:
      tableFilters.tagKeys.length > 0
        ? tableFilters.tagKeys
        : reportScope?.tagKeys,
    transactionTypes: tableFilters.transactionTypes,
    ...(memberKeys ? { memberKeys } : {}),
    ...(merchantFilter.value ? { merchantSearch: merchantFilter.value } : {}),
    ...(tableFilters.needsReview ? { unreviewedOnly: true } : {}),
    ...(reportScope
      ? {
          statuses: reportScope.statuses,
          excludeTransfers: reportScope.excludeTransfers,
          excludeNonSpending: reportScope.excludeNonSpending,
          direction: reportScope.direction,
          merchantKeys: reportScope.merchantKeys,
          memberCurrency: reportScope.memberCurrency,
        }
      : {}),
  };

  const {
    data: transactionsData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: isLoadingTransactions,
    isPlaceholderData: showsPreviousFilter,
    isError: listFailed,
    refetch,
  } = useInfiniteTransactions(listFilter, {
    enabled: accountsData?.accounts && accountsData.accounts.length > 0,
    // Only seed the query key the server actually rendered.
    //
    // `initialData` applies to whatever key is current, and changing the
    // date range makes a *new* key. Passed unconditionally, every range
    // the user picked was seeded with the server payload for the
    // **default** range — and because the global `staleTime` is 60s, that
    // stale seed counted as fresh, so no fetch fired. Changing the date
    // filter silently did nothing for a minute.
    // A table filter makes this a different query too, so it must not be seeded
    // with the server's unfiltered payload — the same trap the date range fell into.
    ...serverSeed(
      isServerRenderedQuery && !hasTableFilters
        ? initialTransactionsData
        : undefined,
      serverRenderedAt,
    ),
  });

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs(
    serverSeed(initialConfigsData, serverRenderedAt),
  );

  // Whether the household has any transaction at all. A cached query rather than a server prop,
  // so a first transaction added here (on any date) brings the ledger in.
  const { data: anyTransactionsData, isLoading: isLoadingAnyTransactions } =
    useTransactions(
      ANY_TRANSACTION_REQUEST,
      serverSeed(initialAnyTransactionsData, serverRenderedAt),
    );
  // Unknown (the request failed) counts as some: the ledger keeps its filters either way.
  const hasAnyTransactions = anyTransactionsData
    ? hasRealTransaction(anyTransactionsData.transactions)
    : true;

  const isLoading =
    isLoadingAccountsData ||
    isLoadingTransactions ||
    isLoadingConfigs ||
    isLoadingAnyTransactions;

  // Transactions go only into accounts the person may change; rows of a view-only account
  // keep their edit actions off.
  const { editableAccounts, formAccounts } = useTransactionFormAccounts(
    isAddManualTransactionModalOpen || isImportTransactionModalOpen,
    accountsData?.accounts ?? [],
  );
  const viewOnlyAccountKeys = readOnlyAccountKeys(accountsData?.accounts);

  const noAccounts =
    !isLoadingAccountsData &&
    accountsData?.accounts &&
    accountsData.accounts.length === 0;

  const noTransactions =
    !isLoadingTransactions &&
    transactionsData?.transactions &&
    transactionsData.transactions.length === 0;

  /*
   * The first-run state only for a household with no transaction at all. A filter, a date range
   * or a member that matches nothing keeps the ledger, its filters and the table's own empty
   * message: replacing them would leave no way to clear the filter, and a household whose rows
   * are all older than the default window would get no date picker. The other conditions keep the
   * ledger for a household whose only rows are opening balances (no transactions, yet listed).
   */
  const showTransactionsEmptyState =
    noTransactions &&
    !hasAnyTransactions &&
    !hasUsedDateFilter &&
    !memberKeys &&
    !merchantFilter.value &&
    !hasTableFilters &&
    !showHiddenTransactions;

  if (isLoading) {
    return <Spinner />;
  }

  // No accounts empty state
  if (noAccounts) {
    return (
      <>
        <AccountsTransactionsEmptyState
          onAddAccount={() => setAccountAddModalIsOpen(true)}
          onAddTransaction={openAddManualTransactionModal}
          noAccounts
        />
        <AccountAddModal
          isOpen={accountAddModalIsOpen}
          setOpen={setAccountAddModalIsOpen}
          onAddSyncAccountClick={onAddSyncAccountClick}
          onAddOfflineAccountClick={onAddOfflineAccountClick}
          trigger={false}
        />
        <AccountAddSyncModal
          isOpen={accountAddSyncModalIsOpen}
          setOpen={closeAccountAddSyncModal}
        />
        <AccountAddOfflineModal
          isOpen={accountAddOfflineModalIsOpen}
          closeModal={closeAccountAddOfflineModal}
          onSuccess={openCreatedAccount}
        />
      </>
    );
  }

  // No transactions at all: the first-run state
  if (showTransactionsEmptyState) {
    return (
      <>
        <AccountsTransactionsEmptyState
          onAddAccount={() => setAccountAddModalIsOpen(true)}
          onAddTransaction={openAddManualTransactionModal}
          // The import picks the account from those the person may write to.
          onImport={
            editableAccounts.length > 0 ? openImportTransactionModal : undefined
          }
        />
        {formAccounts.length > 0 ? (
          <>
            <AccountTransactionAddModal
              isOpen={isAddManualTransactionModalOpen}
              setOpen={setIsAddManualTransactionOpen}
              accounts={formAccounts}
              trigger={null}
            />
            <AccountTransactionImportModal
              isOpen={isImportTransactionModalOpen}
              setOpen={setIsImportTransactionModalOpen}
              accounts={formAccounts}
              trigger={null}
            />
          </>
        ) : null}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      {/* Header */}
      <PageHeader
        title={t("transactions")}
        badge={
          <span className="hidden sm:inline-flex">
            <AccountsTransactionsOnboarding />
          </span>
        }
        actions={
          <>
            {/* Anyone can narrow the list to a member's rows, even with nothing to add to. */}
            <MemberFilterControl />
            {formAccounts.length > 0 ? (
              <>
                <ImportTransactionsMenu onImport={openImportTransactionModal} />
                <AccountTransactionImportModal
                  isOpen={isImportTransactionModalOpen}
                  setOpen={setIsImportTransactionModalOpen}
                  accounts={formAccounts}
                  trigger={null}
                />
                <AccountTransactionAddModal
                  isOpen={isAddManualTransactionModalOpen}
                  setOpen={setIsAddManualTransactionOpen}
                  accounts={formAccounts}
                  trigger={
                    <ToolbarAction
                      label={t("add-transaction")}
                      icon={<Plus className="size-4" />}
                    />
                  }
                />
              </>
            ) : null}
          </>
        }
      />

      {reportScope && !spendingReview ? (
        <TransactionsReportScope
          totalAmount={transactionsData?.totalAmount}
          completeness={transactionsData?.completeness}
        />
      ) : null}

      <TransactionsLead
        fromDate={transactionDateRange?.from}
        toDate={transactionDateRange?.to}
        exactRange={exactRange}
        viewTotal={transactionsData?.total}
      />

      {!reportScope && !memberKeys && !merchantFilter.value && !hasUsedDateFilter && !hasTableFilters && !showHiddenTransactions && hasAnyTransactions && !listFailed ? (
        <FirstSpendingInsight writable={editableAccounts.length > 0} />
      ) : null}
      {spendingReview ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div>
            <h2 className="font-medium">{t("transactionsPage.insight.review")}</h2>
            {transactionDateRange?.from && transactionDateRange.to ? (
              <p className="text-muted-foreground">
                {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).formatRange(transactionDateRange.from, transactionDateRange.to)}
              </p>
            ) : null}
          </div>
          <Link href="/accounts/transactions" className="text-primary inline-flex min-h-11 items-center underline">
            {t("transactionsPage.report-scope.show-all")}
          </Link>
        </div>
      ) : null}

      {/* Transactions ledger */}
      {spendingReview && listFailed ? (
        <div role="alert">
          {t("transactionsPage.insight.error")}
          <Button variant="link" onClick={() => void refetch()}>{t("retry")}</Button>
        </div>
      ) : <TransactionsTable
        spendingReview={spendingReview}
        withFilters={!spendingReview}
        layout="ledger"
        transactions={transactionsData?.transactions ?? []}
        serverTotal={transactionsData?.total}
        paginationBoundsKnown={!hasNextPage}
        paginationDataReady={transactionsData !== undefined}
        footerActions={
          // Only rendered when the server says there is another page, so it
          // cannot appear on a fully-loaded list and promise nothing.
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
        merchantFilter={merchantFilter}
        // While a new filter still shows the previous one's rows, "all matching" would reach rows
        // the person has not seen.
        selectionFilter={showsPreviousFilter ? undefined : listFilter}
        categories={configsData?.categories ?? []}
        accountChoices={accountsData?.accounts.map((account) => ({
          accountKey: account.accountKey,
          accountName: account.accountName ?? null,
        }))}
        transactionTypeChoices={configsData?.transactionTypes.map(
          (type) => type.name,
        )}
        transactionDateRange={transactionDateRange}
        setTransactionDateRange={handleDateRangeChange}
        showHiddenTransactions={showHiddenTransactions}
        onShowHiddenTransactionsChange={setShowHiddenTransactions}
        withSelectRow={!spendingReview}
        withMultiSelectRow={!spendingReview}
        readOnlyAccountKeys={viewOnlyAccountKeys}
      />}
      <footer>
        <AccountsFreshness accounts={accountsData?.accounts} />
      </footer>
    </div>
  );
}
