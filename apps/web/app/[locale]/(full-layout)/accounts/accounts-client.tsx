"use client";

import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import AccountsCategorySpending from "@/components/account/AccountsCategorySpending";
import AccountsEmptyStateV2 from "@/components/account/AccountsEmptyStateV2";
import AccountsList from "@/components/account/AccountsList";
import AccountTransactionAddModal from "@/components/account/AccountTransactionAddModal";
import AccountTransactionImportModal from "@/components/account/AccountTransactionImportModal";
import BankAccountSyncStatusBanner from "@/components/account/BankAccountSyncStatusBanner";
import BankConnectionResultNotice from "@/components/account/BankConnectionResultNotice";
import { FirstTransactionsActions } from "@/components/account/FirstTransactionsActions";
import { clampSyncedAt } from "@/components/account/sync-time";
import TransactionsList from "@/components/account/TransactionsList";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import {
  PageActionsMenu,
  useImportTransactionsAction,
  useTimeframeOptions,
} from "@/components/layout/PageActionsMenu";
import { PageHeader } from "@/components/layout/PageHeader";
import { AccountsOnboarding } from "@/components/onboarding/AccountsOnboarding";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { DataProvenance } from "@/components/ui/DataProvenance";
import { Link } from "@/components/ui/Link";
import { MonthBars } from "@/components/ui/MonthBars";
import {
  LEAD_CHART_CLASS,
  LeadChange,
  LeadFigure,
  LeadStat,
  PageLead,
} from "@/components/ui/PageLead";
import {
  RowsSkeleton,
  Section,
  SectionRow,
} from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import { useRouter } from "@/i18n/navigation";
import { getAggregateFreshness } from "@/lib/account/accounts-freshness";
import { aggregateMetrics } from "@/lib/account/accounts-metrics";
import { getAccountsCashflowFromDate } from "@/lib/account/accounts-overview-state";
import { hasRealTransaction } from "@/lib/account/real-transactions";
import { useAccountCreationAccess } from "@/lib/account/useAccountCreationAccess";
import { useBankConnectionResult } from "@/lib/account/useBankConnectionResult";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import { useTransactionFormAccounts } from "@/lib/account/useTransactionFormAccounts";
import type {
  Account,
  GetAccountsResponse,
} from "@/lib/api/account/useAccounts";
import useAccounts from "@/lib/api/account/useAccounts";
import useAccountsCashflow from "@/lib/api/account/useAccountsCashflow";
import useAccountsMetrics from "@/lib/api/account/useAccountsMetrics";
import useBalanceSeries from "@/lib/api/account/useBalanceSeries";
import useTransactions from "@/lib/api/account/useTransactions";
import type { GetConfigsResponse } from "@/lib/api/configs/useConfigs";
import useConfigs from "@/lib/api/configs/useConfigs";
import { useUser } from "@/lib/auth/user-context";
import { useStaysOpen } from "@/lib/household/useStaysOpen";
import {
  cancelFirstRunHandoff,
  completeFirstRunHandoff,
  getFirstRunStepRoute,
} from "@/lib/onboarding/firstRunOnboarding";
import { serverSeed } from "@/lib/query/server-seed";
import { invalidateAccounts } from "@/lib/utils/queryInvalidation";
import { useHydrated } from "@/lib/utils/useHydrated";

import {
  type AccountsTimeframe,
  getAccountsTimeframeRange,
} from "./accounts-timeframe";

// Code-split: the chart library is heavy.
const AccountBalanceChart = dynamic(
  () => import("@/components/account/AccountBalanceChart"),
  { loading: () => <Skeleton className={LEAD_CHART_CLASS} /> },
);

/** The change beside the total names the period it is over. */
const CHANGE_LABELS = {
  "1M": "accounts-overview-lead.change-1m",
  "3M": "accounts-overview-lead.change-3m",
  "6M": "accounts-overview-lead.change-6m",
  YTD: "accounts-overview-lead.change-ytd",
  "1Y": "accounts-overview-lead.change-1y",
} as const;

/** A year of bars is the most the column can hold. */
const MONTHS_SHOWN = 12;

interface AccountsClientProps {
  serverRenderedAt: number;
  initialAccountsData: GetAccountsResponse;
  initialConfigsData: GetConfigsResponse;
}

// ---------- Main Component ----------

export default function AccountsClient({
  serverRenderedAt,
  initialAccountsData,
  initialConfigsData,
}: AccountsClientProps) {
  const t = useTranslations();
  const searchParams = useSearchParams();
  const router = useRouter();
  const openCreatedAccount = useOpenCreatedAccount();
  const queryClient = useQueryClient();
  const user = useUser();
  const { canAddAccount } = useAccountCreationAccess();
  // Back from a bank connection this page started.
  const bankConnection = useBankConnectionResult();
  // True when this mount is the hydration of server HTML (a hard load), as
  // opposed to a client-side navigation. Captured once: it describes where
  // `initialAccountsData` came from, not the current render.
  const hydrated = useHydrated();
  const [initialDataIsFromThisRequest] = useState(!hydrated);

  // Timeframe management
  const timeframes = useTimeframeOptions();

  const [timeframe, setTimeframe] = useState<AccountsTimeframe>("YTD");
  const { fromDate, toDate } = useMemo(
    () => getAccountsTimeframeRange(timeframe),
    [timeframe],
  );

  // Data hooks
  const {
    data: accountsData,
    isError: isAccountsError,
    isFetching: isAccountsFetching,
    isLoading: isLoadingAccountsData,
  } = useAccounts(serverSeed(initialAccountsData, serverRenderedAt));

  const {
    data: transactionsData,
    isLoading: isLoadingTransactionsData,
    isError: isTransactionsError,
    isPlaceholderData: isTransactionsPlaceholder,
  } = useTransactions({ includeEmptyAccounts: true, fromDate, toDate });
  // The Balance growth chart: the period's daily balance, summed by the API in one request.
  const balanceSeriesRequest = useMemo(
    () => ({ fromDate, toDate }),
    [fromDate, toDate],
  );
  const balanceChart = useBalanceSeries(balanceSeriesRequest, {
    placeholderData: keepPreviousData,
  });

  const cashflowFromDate = useMemo(
    () => getAccountsCashflowFromDate(fromDate),
    [fromDate],
  );

  const {
    data: accountsCashflowData,
    isError: isCashflowError,
    isLoading: isLoadingAccountsCashflowData,
    isPlaceholderData: isAccountsCashflowPlaceholderData,
  } = useAccountsCashflow({ fromDate: cashflowFromDate });

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs(
    serverSeed(initialConfigsData, serverRenderedAt),
  );

  const isLoadingTransactions = isLoadingTransactionsData || isLoadingConfigs;

  // All Time has no start. An end date distinguishes it from the API's
  // default request for the current month.
  const metricsToDate = useMemo(() => toDate ?? new Date(), [toDate]);
  const {
    data: accountsMetricsData,
    isLoading: isLoadingAccountsMetricsData,
    isPlaceholderData: isAccountsMetricsPlaceholderData,
  } = useAccountsMetrics({ fromDate, toDate: metricsToDate });

  // The new bank's accounts were created before the redirect back here.
  const handledSuccessRef = useRef(false);
  useEffect(() => {
    if (bankConnection !== "success" || handledSuccessRef.current) return;
    handledSuccessRef.current = true;
    void invalidateAccounts(queryClient);
  }, [bankConnection, queryClient]);

  // Modal state
  const firstRunMode = searchParams.get("firstRun");
  const shouldOpenAdd = searchParams.get("add") === "true";
  const [accountAddModalIsOpen, setAccountAddModalIsOpen] = useState(
    shouldOpenAdd && !firstRunMode,
  );
  const [accountAddSyncModalIsOpen, setAccountAddSyncModalIsOpen] = useState(
    shouldOpenAdd && firstRunMode === "sync",
  );
  const [accountAddOfflineModalIsOpen, setAccountAddOfflineModalIsOpen] =
    useState(shouldOpenAdd && firstRunMode === "manual");
  const [isAddManualTransactionModalOpen, setIsAddManualTransactionOpen] =
    useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const accountFormStaysOpen = useStaysOpen(
    accountAddModalIsOpen ||
      accountAddSyncModalIsOpen ||
      accountAddOfflineModalIsOpen,
    canAddAccount,
  );
  // The household role controls account creation. A member can add a new
  // account even when every existing account is shared with them to view.
  const { editableAccounts, formAccounts } = useTransactionFormAccounts(
    isAddManualTransactionModalOpen || isImportModalOpen,
    accountsData?.accounts ?? [],
    canAddAccount,
  );
  const hasEditableAccounts = editableAccounts.length > 0;

  const importAction = useImportTransactionsAction(() =>
    setIsImportModalOpen(true),
  );
  const [pendingCsvImport, setPendingCsvImport] = useState(false);
  const [isRecoveryCsvImport, setIsRecoveryCsvImport] = useState(false);

  const onAddSyncAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddSyncModalIsOpen(true);
  };
  const onRecoveryRetry = () => {
    onAddSyncAccountClick();
  };
  const closeAccountAddSyncModal = () => {
    setAccountAddSyncModalIsOpen(false);
  };
  const onAddOfflineAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddOfflineModalIsOpen(true);
  };
  const onRecoveryManual = () => {
    onAddOfflineAccountClick();
  };
  const onRecoveryImport = () => {
    setIsRecoveryCsvImport(true);
    if ((accountsData?.accounts?.length ?? 0) === 0) {
      setPendingCsvImport(true);
      onAddOfflineAccountClick();
      return;
    }
    setIsImportModalOpen(true);
  };
  const openAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(true);
  };
  const closeAccountAddOfflineModal = () => {
    setAccountAddOfflineModalIsOpen(false);
  };
  // A statement waiting on an account opens on it; mid onboarding the account step goes on;
  // otherwise the new account opens on its own page, which offers its first transactions.
  const handleOfflineAccountSuccess = async (account: Account | null) => {
    if (pendingCsvImport) {
      setPendingCsvImport(false);
      setIsImportModalOpen(true);
      return;
    }

    if (
      completeFirstRunHandoff(
        "account",
        { accountStep: "manual_added", currentStep: "sync_value" },
        user?.id,
      )
    ) {
      router.replace(getFirstRunStepRoute("sync_value"));
      return;
    }

    openCreatedAccount(account);
  };

  const handleCsvImportSuccess = () => {
    setPendingCsvImport(false);
    setIsRecoveryCsvImport(false);
    setIsImportModalOpen(false);

    if (
      completeFirstRunHandoff(
        "account",
        { accountStep: "manual_added", currentStep: "sync_value" },
        user?.id,
      )
    ) {
      router.replace(getFirstRunStepRoute("sync_value"));
      return;
    }

    router.replace("/accounts");
  };

  const setRecoveryImportModalOpen = (open: boolean) => {
    setIsImportModalOpen(open);
    if (open || !isRecoveryCsvImport) return;

    setPendingCsvImport(false);
    setIsRecoveryCsvImport(false);
    if (cancelFirstRunHandoff("account", "account", user?.id)) {
      router.replace(getFirstRunStepRoute("account"));
      return;
    }
    router.replace("/accounts");
  };

  // A CSV import waiting on the first account opens as soon as one exists
  // (adjusted during render rather than in an effect).
  if (pendingCsvImport && (accountsData?.accounts?.length ?? 0) > 0) {
    setPendingCsvImport(false);
    setIsImportModalOpen(true);
  }

  // Loading state
  if (isLoadingAccountsData) {
    return <Spinner />;
  }

  // If server-side fetch returned empty but client is still refetching,
  // show a spinner until we know the real state. This handles the case
  // where accounts were created (e.g. during onboarding) but the server
  // component fetch ran before the API had them, while the client-side
  // refetch will return the real accounts.
  //
  // Not on a hard load: the server never refetches, so it renders the empty
  // state, but by the time this boundary hydrates the layout's own accounts
  // query (FirstRunOnboardingRedirectGate) is already in flight. Showing the
  // spinner then replaced the server HTML with a hydration error on every
  // hard load of /accounts with no accounts. Data the server fetched for this
  // very request cannot be the stale snapshot this guard exists for; that
  // only happens when a client-side navigation reuses an older payload.
  if (
    !initialDataIsFromThisRequest &&
    initialAccountsData &&
    (!initialAccountsData.accounts ||
      initialAccountsData.accounts.length === 0) &&
    isAccountsFetching
  ) {
    return <Spinner />;
  }

  const hasAccounts =
    !isLoadingAccountsData &&
    accountsData?.accounts &&
    accountsData.accounts.length > 0;
  const recoveryBanner =
    bankConnection === "error" && canAddAccount ? (
      <BankAccountSyncStatusBanner
        csvRequiresAccount={!hasAccounts}
        onRetryBankConnection={onRecoveryRetry}
        onAddAccountManually={onRecoveryManual}
        onImportStatement={importAction ? onRecoveryImport : undefined}
      />
    ) : bankConnection === "success" ? (
      <div className="flex flex-col gap-4">
        <BankConnectionResultNotice result={bankConnection} />
        <ExistingAccountOffers />
      </div>
    ) : bankConnection === "no_accounts" ? (
      <BankConnectionResultNotice result={bankConnection} />
    ) : null;

  // Empty state — data-forward preview
  if (!hasAccounts && !recoveryBanner) {
    return <AccountsEmptyStateV2 />;
  }

  // Links and bank recovery can open these dialogs without the toolbar.
  const accountDialogs = canAddAccount || accountFormStaysOpen ? (
    <>
      <AccountAddSyncModal
        isOpen={accountAddSyncModalIsOpen}
        setOpen={closeAccountAddSyncModal}
      />
      <AccountAddOfflineModal
        isOpen={accountAddOfflineModalIsOpen}
        closeModal={closeAccountAddOfflineModal}
        onSuccess={handleOfflineAccountSuccess}
        onCancel={() => {
          setPendingCsvImport(false);
          setIsRecoveryCsvImport(false);
        }}
      />
    </>
  ) : null;

  if (!hasAccounts) {
    return (
      <div className="flex flex-col gap-6">
        <AccountsEmptyStateV2 recoveryState={recoveryBanner} />
        {accountDialogs}
      </div>
    );
  }

  // Viewer-currency total from the API (same rate source as the balance chart's point for today),
  // falling back to the legacy sum only for payloads from older servers.
  const totalBalance =
    accountsData?.totalBalance !== undefined
      ? accountsData.totalBalance
      : (accountsData?.accounts?.reduce<number | null>(
          (sum, account) =>
            sum === null || account.appuserCurrencyBalance === null
              ? null
              : sum + account.appuserCurrencyBalance,
          0,
        ) ?? null);
  const totalCompleteness = accountsData?.completeness;
  // Each figure is labelled with the currency its own response names: the accounts list's for
  // the total, the metrics' for the change and the flow cards, the cash flow's for its chart.
  // Never the first account's, which may belong to a member who keeps another currency; a
  // response that names none (an older API) shows the plain figure (`currency={null}`).
  const balanceCurrency = accountsData?.currencyCode ?? null;
  const metricsCurrency =
    accountsMetricsData?.currencyCode ??
    accountsMetricsData?.completeness?.currencyCode ??
    null;

  // Net change = inflow - outflow for the period
  const metricsAgg =
    accountsMetricsData?.metrics && accountsMetricsData.metrics.length > 0
      ? aggregateMetrics(accountsMetricsData.metrics)
      : null;
  const netChange =
    metricsAgg &&
    timeframe !== "ALL" &&
    accountsMetricsData?.completeness?.isComplete !== false
      ? metricsAgg.inflowCurrent - metricsAgg.outflowCurrent
      : null;

  const accountsFreshness = getAggregateFreshness(accountsData?.accounts);
  const accountCount = accountsData?.accounts?.length ?? 0;
  const isLoadingMetrics =
    isLoadingAccountsMetricsData && !isAccountsMetricsPlaceholderData;

  // The newest months first from the API; the bars read left to right.
  const cashflowMonths = [...(accountsCashflowData?.cashflow ?? [])]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MONTHS_SHOWN);

  // Empty charts repeat the same prompt and push the first transaction below
  // the fold. A real balance series, older cash flow or a missing-rate warning
  // can still be useful even when the current period has no transactions.
  const noActivity =
    !isLoadingTransactions &&
    !isTransactionsError &&
    !isTransactionsPlaceholder &&
    transactionsData?.transactions !== undefined &&
    !hasRealTransaction(transactionsData.transactions);
  const omitBalanceChart =
    noActivity &&
    !balanceChart.isLoading &&
    !balanceChart.isError &&
    !balanceChart.isPlaceholderData &&
    balanceChart.data?.points.length === 0 &&
    balanceChart.data.completeness?.isComplete !== false;
  const omitCashflow =
    noActivity &&
    !isLoadingAccountsCashflowData &&
    !isCashflowError &&
    !isAccountsCashflowPlaceholderData &&
    cashflowMonths.length === 0;

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("navigation.accounts")}
          badge={
            <span className="hidden sm:inline-flex">
              <AccountsOnboarding />
            </span>
          }
          actions={
            <>
              <PageActionsMenu
                actions={
                  hasEditableAccounts
                    ? [
                        {
                          icon: Plus,
                          label: t("add-transaction"),
                          onSelect: openAddManualTransactionModal,
                        },
                        importAction,
                      ]
                    : []
                }
                timeframe={{
                  options: timeframes,
                  value: timeframe,
                  onChange: setTimeframe,
                }}
              />
              {canAddAccount || accountFormStaysOpen ? (
                <AccountAddModal
                  isOpen={accountAddModalIsOpen}
                  setOpen={setAccountAddModalIsOpen}
                  onAddSyncAccountClick={onAddSyncAccountClick}
                  onAddOfflineAccountClick={onAddOfflineAccountClick}
                  trigger={
                    <ToolbarAction
                      label={t("add-account")}
                      icon={<Plus aria-hidden />}
                    />
                  }
                />
              ) : null}
            </>
          }
        />
        {formAccounts.length > 0 ? (
          <>
            <AccountTransactionImportModal
              isOpen={isImportModalOpen}
              setOpen={setRecoveryImportModalOpen}
              accounts={formAccounts}
              onImportSuccess={handleCsvImportSuccess}
              trigger={null}
            />
            <AccountTransactionAddModal
              isOpen={isAddManualTransactionModalOpen}
              setOpen={setIsAddManualTransactionOpen}
              accounts={formAccounts}
              trigger={null}
            />
          </>
        ) : null}

        {recoveryBanner}

        <PageLead
          figure={
            <LeadFigure value={totalBalance} currency={balanceCurrency} />
          }
          stats={
            isLoadingMetrics ? (
              <div className="flex gap-8" aria-hidden="true">
                <Skeleton className="h-12 w-28" />
                <Skeleton className="h-12 w-28" />
              </div>
            ) : metricsAgg ? (
              <>
                <LeadStat label={t("inflow")}>
                  <Amount
                    value={metricsAgg.inflowCurrent}
                    currency={metricsCurrency}
                  />
                </LeadStat>
                <LeadStat label={t("outflow")}>
                  <Amount
                    value={metricsAgg.outflowCurrent}
                    currency={metricsCurrency}
                  />
                </LeadStat>
                <LeadStat label={t("accounts-overview-lead.saved")}>
                  <Amount
                    value={metricsAgg.inflowCurrent - metricsAgg.outflowCurrent}
                    currency={metricsCurrency}
                  />
                </LeadStat>
              </>
            ) : null
          }
          aside={
            omitBalanceChart ? null : (
              <section aria-label={t("balance-growth")}>
                {balanceChart.isLoading ? (
                  <Skeleton className={LEAD_CHART_CLASS} aria-hidden="true" />
                ) : balanceChart.isError ? (
                  // A failed request is not an empty chart: say so, and offer to try again.
                  <DataLoadError
                    error={balanceChart.error}
                    onRetry={() => void balanceChart.refetch()}
                  />
                ) : balanceChart.data && balanceChart.data.points.length > 0 ? (
                  // Every account counts on every day, one with no row in the period at its balance,
                  // and today at the balance the list shows: the line ends on the figure beside it.
                  <AccountBalanceChart
                    compact
                    className={`${LEAD_CHART_CLASS} aspect-auto w-full`}
                    currencyCode={balanceChart.data.currencyCode}
                    points={balanceChart.data.points}
                  />
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {t("empty-chart-description")}
                  </p>
                )}
                {/* An account no rate converts is left out of every point, and named here. */}
                <UnconvertedAmountsNotice
                  className="mt-3"
                  completeness={balanceChart.data?.completeness}
                />
              </section>
            )
          }
        >
          {/* A total summed from bank connections says how old it is: as old as its
              oldest sync, because it is only as current as its stalest account. */}
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>
              {t("accounts-overview-lead.count", { count: accountCount })}
            </span>
            {accountsFreshness ? (
              <DataProvenance
                className="text-sm"
                updatedAt={clampSyncedAt(accountsFreshness.oldestSyncedAt)}
                isStale={accountsFreshness.isStale}
                errorLabel={
                  accountsFreshness.hasError
                    ? t("provenance-balances-stale")
                    : undefined
                }
                label={(time) => t("provenance-balances-updated", { time })}
              />
            ) : null}
          </div>
          {totalBalance !== null &&
          netChange !== null &&
          netChange !== 0 &&
          timeframe !== "ALL" ? (
            <LeadChange value={netChange} currency={metricsCurrency}>
              {t(CHANGE_LABELS[timeframe])}
            </LeadChange>
          ) : null}
          {totalCompleteness && !totalCompleteness.isComplete ? (
            <UnconvertedAmountsNotice
              className="text-xs"
              completeness={totalCompleteness}
              scope="total"
            />
          ) : totalBalance === null ? (
            <p className="text-muted-foreground text-xs">
              {t("total-balance-incomplete")}
            </p>
          ) : null}
          {isLoadingMetrics ? null : (
            <UnconvertedAmountsNotice
              className="text-xs"
              completeness={accountsMetricsData?.completeness}
            />
          )}
        </PageLead>
      </div>

      <SectionRow>
        <div className="flex flex-col gap-8 sm:gap-12">
          <Section
            id="accounts-list-heading"
            title={t("accounts-overview-lead.balances")}
          >
            <AccountsList
              accounts={accountsData?.accounts ?? []}
              completeness={totalCompleteness}
              currencyCode={accountsData?.currencyCode}
              totalBalance={accountsData?.totalBalance}
              showTotal={false}
            />
          </Section>

          {!omitCashflow && (
            <Section
              id="cashflow-heading"
              title={t("accounts-overview-lead.left-over")}
              aside={
                cashflowMonths.length > 1
                  ? t("accounts-overview-lead.last-months", {
                      count: cashflowMonths.length,
                    })
                  : null
              }
            >
              {isLoadingAccountsCashflowData &&
              !isAccountsCashflowPlaceholderData ? (
                <Skeleton className="h-44" aria-hidden="true" />
              ) : cashflowMonths.length > 0 ? (
                <MonthBars
                  months={cashflowMonths}
                  currency={accountsCashflowData?.completeness?.currencyCode}
                  today={new Date()}
                  label={t("accounts-overview-lead.left-over")}
                />
              ) : (
                <p className="text-muted-foreground text-sm">
                  {t("empty-chart-description")}
                </p>
              )}
            </Section>
          )}
        </div>

        <Section
          id="last-transactions-heading"
          title={t("last-transactions")}
          aside={
            <Link
              href="/accounts/transactions"
              className="text-primary text-sm font-medium no-underline hover:underline"
            >
              {t("all-transactions")}
            </Link>
          }
        >
          {isLoadingTransactions ? (
            <RowsSkeleton rows={8} />
          ) : !noActivity &&
            transactionsData?.transactions &&
            transactionsData.transactions.length > 0 ? (
            <TransactionsList transactions={transactionsData.transactions} />
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-muted-foreground text-sm">
                {t("empty-transactions-description")}
              </p>
              {hasEditableAccounts ? (
                <FirstTransactionsActions
                  onAdd={openAddManualTransactionModal}
                  onImport={() => setIsImportModalOpen(true)}
                />
              ) : null}
            </div>
          )}
        </Section>
      </SectionRow>

      {/* Spending by category: follows the member filter, its control in the section's head. */}
      <AccountsCategorySpending fromDate={fromDate} toDate={toDate} />

      {accountDialogs}
    </div>
  );
}
