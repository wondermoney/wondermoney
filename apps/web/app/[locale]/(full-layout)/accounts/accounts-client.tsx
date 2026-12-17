"use client";

import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  Landmark,
  Plus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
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
import MetricsCards from "@/components/account/MetricsCards";
import { clampSyncedAt } from "@/components/account/sync-time";
import TransactionsList from "@/components/account/TransactionsList";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import TimeframeSelect from "@/components/dashboard/TimeframeSelect";
import { AccountsOnboarding } from "@/components/onboarding/AccountsOnboarding";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { DataProvenance } from "@/components/ui/DataProvenance";
import { Link } from "@/components/ui/Link";
import { StatCardsSkeleton } from "@/components/ui/PageSkeleton";
import { Section } from "@/components/ui/RuledSection";
import { Spinner } from "@/components/ui/Spinner";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import { useRouter } from "@/i18n/navigation";
import { writableAccounts } from "@/lib/account/account-access";
import { getAggregateFreshness } from "@/lib/account/accounts-freshness";
import { aggregateMetrics } from "@/lib/account/accounts-metrics";
import { getAccountsCashflowFromDate } from "@/lib/account/accounts-overview-state";
import { useBankConnectionResult } from "@/lib/account/useBankConnectionResult";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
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
import {
  cancelFirstRunHandoff,
  completeFirstRunHandoff,
  getFirstRunStepRoute,
} from "@/lib/onboarding/firstRunOnboarding";
import { serverSeed } from "@/lib/query/server-seed";
import { cn } from "@/lib/utils";
import { invalidateAccounts } from "@/lib/utils/queryInvalidation";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useHydrated } from "@/lib/utils/useHydrated";

import {
  type AccountsTimeframe,
  getAccountsTimeframeRange,
} from "./accounts-timeframe";

// Code-split heavy chart components
const AccountsCashflowChart = dynamic(
  () => import("@/components/account/AccountsCashflowChart"),
  { loading: () => <Spinner /> },
);
const AccountBalanceChart = dynamic(
  () => import("@/components/account/AccountBalanceChart"),
  { loading: () => <Spinner /> },
);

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
  // Back from a bank connection this page started.
  const bankConnection = useBankConnectionResult();
  // True when this mount is the hydration of server HTML (a hard load), as
  // opposed to a client-side navigation. Captured once: it describes where
  // `initialAccountsData` came from, not the current render.
  const hydrated = useHydrated();
  const [initialDataIsFromThisRequest] = useState(!hydrated);

  // Timeframe management
  const timeframes = [
    { label: t("timeframe-1m"), value: "1M" },
    { label: t("timeframe-3m"), value: "3M" },
    { label: t("timeframe-6m"), value: "6M" },
    { label: t("timeframe-ytd"), value: "YTD" },
    { label: t("timeframe-1y"), value: "1Y" },
    { label: t("timeframe-all"), value: "ALL" },
  ];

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

  const { data: transactionsData, isLoading: isLoadingTransactionsData } =
    useTransactions({ includeEmptyAccounts: true, fromDate, toDate });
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
  const [pendingCsvImport, setPendingCsvImport] = useState(false);
  const [isRecoveryCsvImport, setIsRecoveryCsvImport] = useState(false);
  const formatCurrency = useFormatCurrency();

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
  const closeAddManualTransactionModal = () => {
    setIsAddManualTransactionOpen(false);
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
  // Transactions go only into accounts the person may change, not ones shared to view.
  const editableAccounts = writableAccounts(accountsData?.accounts ?? []);
  const hasEditableAccounts = editableAccounts.length > 0;

  const recoveryBanner =
    bankConnection === "error" ? (
      <BankAccountSyncStatusBanner
        csvRequiresAccount={!hasAccounts}
        onRetryBankConnection={onRecoveryRetry}
        onAddAccountManually={onRecoveryManual}
        onImportStatement={onRecoveryImport}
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

  if (!hasAccounts) {
    return (
      <div className="flex flex-col gap-6">
        <AccountsEmptyStateV2 recoveryState={recoveryBanner} />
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
  const netChange = metricsAgg && timeframe !== "ALL" && accountsMetricsData?.completeness?.isComplete !== false
    ? metricsAgg.inflowCurrent - metricsAgg.outflowCurrent
    : null;

  const accountsFreshness = getAggregateFreshness(accountsData?.accounts);

  return (
    <div className="flex flex-col gap-6 sm:gap-10 lg:gap-12">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 md:items-start">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-foreground text-2xl font-semibold tracking-tight lg:text-3xl">
              <span className="sm:hidden">{t("accounts")}</span>
              <span className="hidden sm:inline">{t("accounts-overview")}</span>
            </h1>
            <span className="hidden sm:inline-flex">
              <AccountsOnboarding />
            </span>
          </div>
          {/* No subtitle. It read "This is a summary of your accounts,
              including balance growth, latest transactions and insights" —
              a description of what the page already shows, above the page
              showing it. § 9's subtitle rule, applied per route rather than
              swept: Goals keeps its line, because "set aside budgeted money"
              explains the envelope concept the feature rests on. */}
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <TimeframeSelect
            timeframes={timeframes}
            timeframe={timeframe}
            setTimeframe={(value) => setTimeframe(value as AccountsTimeframe)}
          />
          <div className="flex items-center gap-1 sm:gap-2">
            {hasEditableAccounts ? (
              <AccountTransactionImportModal
                isOpen={isImportModalOpen}
                setOpen={setRecoveryImportModalOpen}
                accounts={editableAccounts}
                onImportSuccess={handleCsvImportSuccess}
                trigger={
                  <ToolbarAction
                    variant="outline"
                    label={t("import-transactions")}
                    icon={<Download className="size-4" />}
                  />
                }
              />
            ) : null}
            {hasEditableAccounts ? (
              <AccountTransactionAddModal
                isOpen={isAddManualTransactionModalOpen}
                setOpen={(open) =>
                  open
                    ? openAddManualTransactionModal()
                    : closeAddManualTransactionModal()
                }
                accounts={editableAccounts}
                trigger={
                  <ToolbarAction
                    label={t("add-transaction")}
                    icon={<Plus className="size-4" />}
                  />
                }
              />
            ) : null}
            <AccountAddModal
              isOpen={accountAddModalIsOpen}
              setOpen={setAccountAddModalIsOpen}
              onAddSyncAccountClick={onAddSyncAccountClick}
              onAddOfflineAccountClick={onAddOfflineAccountClick}
              trigger={
                <ToolbarAction
                  variant="outline"
                  label={t("add-account")}
                  icon={<Landmark className="size-4" />}
                />
              }
            />
          </div>
        </div>
      </div>

      {/* Alerts */}
      {recoveryBanner}

      {/* Lead: the total balance, then the period's flows as a ruled stat row. */}
      <div className="grid grid-cols-2 gap-4 sm:flex sm:flex-col sm:gap-8">
        <div className="min-w-0">
          <p className="text-muted-foreground sm:text-foreground text-xs sm:text-base sm:font-medium">
            {t("total-balance")}
          </p>
          {/* `flex-wrap`, and the delta group cannot shrink: without either, at
            320px the 3xl figure took the full line and the change printed on
            top of it. The figure goes through <Amount> so a missing total is
            an em-dash with the reason beneath, rather than a sentence sitting
            in the slot where a number belongs. § 9 rules 1, 3 and 5. */}
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Amount
              value={totalBalance}
              currency={balanceCurrency}
              className="font-mono text-xl leading-tight font-medium tracking-tight sm:text-5xl lg:text-6xl"
            />
            {totalBalance !== null && netChange !== null && netChange !== 0 && (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {netChange > 0 ? (
                  <TrendingUp className="text-success-text h-3.5 w-3.5" />
                ) : (
                  <TrendingDown className="text-destructive-text h-3.5 w-3.5" />
                )}
                <Amount
                  value={netChange}
                  currency={metricsCurrency}
                  tone="delta"
                  signed
                  className="font-mono text-xs font-medium sm:text-sm"
                />
                <span className="text-muted-foreground text-xs">
                  {t("vs-previous-period")}
                </span>
              </div>
            )}
          </div>
          {totalCompleteness && !totalCompleteness.isComplete ? (
            <UnconvertedAmountsNotice
              className="mt-1 text-xs"
              completeness={totalCompleteness}
              scope="total"
            />
          ) : totalBalance === null ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {t("total-balance-incomplete")}
            </p>
          ) : null}
        </div>

        {/* Metrics */}
        <section className="max-sm:contents">
          {/* A skeleton in the cards' own shape, not a 96px box with a spinner
            in it — the spinner told you nothing and then reflowed the page
            when it stopped. § 9. */}
          {isLoadingAccountsMetricsData && !isAccountsMetricsPlaceholderData ? (
            <StatCardsSkeleton />
          ) : accountsMetricsData?.metrics &&
            accountsMetricsData.metrics.length > 0 ? (
            <MetricsCards
              compactOnMobile
              className="max-sm:contents max-sm:[&>*]:col-span-1 max-sm:[&>:last-child:nth-child(odd)]:col-span-1"
              comparePeriods={timeframe !== "ALL"}
              completeness={accountsMetricsData.completeness}
              metrics={accountsMetricsData.metrics}
              userCurrency={metricsCurrency}
            />
          ) : (
            <p className="text-muted-foreground text-sm">{t("no-metrics")}</p>
          )}
        </section>
      </div>

      {/* Spending by category: follows the member filter, its control in the section's head. */}
      <div className="max-sm:order-1">
        <AccountsCategorySpending fromDate={fromDate} toDate={toDate} />
      </div>

      {/* Balance chart */}
      <Section
        className="max-sm:order-1"
        id="balance-growth-heading"
        title={t("balance-growth")}
      >
        <div>
          {balanceChart.isLoading ? (
            <div className="flex h-75 items-center justify-center">
              <Spinner />
            </div>
          ) : balanceChart.isError ? (
            // A failed request is not an empty chart: say so, and offer to try again.
            <DataLoadError
              error={balanceChart.error}
              onRetry={() => void balanceChart.refetch()}
            />
          ) : balanceChart.data && balanceChart.data.points.length > 0 ? (
            // Every account counts on every day, one with no row in the period at its balance, and
            // today at the balance the list shows: the line ends on the Total balance above.
            <AccountBalanceChart
              currencyCode={balanceChart.data.currencyCode}
              points={balanceChart.data.points}
            />
          ) : (
            <div className="flex h-50 items-center justify-center">
              <p className="text-muted-foreground text-sm">
                {t("empty-chart-description")}
              </p>
            </div>
          )}
          {/* An account no rate converts is left out of every point, and named here. */}
          <UnconvertedAmountsNotice
            className="mt-3"
            completeness={balanceChart.data?.completeness}
          />
        </div>
      </Section>

      {/* Accounts + Transactions grid */}
      <div className="grid gap-10 lg:grid-cols-5 lg:gap-12">
        {/* Accounts list */}
        <div className="min-w-0 lg:col-span-2">
          <Section id="accounts-list-heading" title={t("accounts")}>
            <AccountsList
              accounts={accountsData?.accounts ?? []}
              completeness={totalCompleteness}
              currencyCode={accountsData?.currencyCode}
              totalBalance={accountsData?.totalBalance}
            />
          </Section>
        </div>

        {/* Recent transactions */}
        <div className="min-w-0 lg:col-span-3">
          <Section
            id="last-transactions-heading"
            title={t("last-transactions")}
            aside={
              <Link
                href="/accounts/transactions"
                className="text-primary text-sm font-medium no-underline hover:underline"
              >
                {t("view-all")}
              </Link>
            }
          >
            {isLoadingTransactions ? (
              <div className="flex h-50 items-center justify-center">
                <Spinner />
              </div>
            ) : transactionsData?.transactions &&
              transactionsData.transactions.length > 0 ? (
              <TransactionsList transactions={transactionsData.transactions} />
            ) : (
              <div className="flex h-50 items-center justify-center px-4 text-center">
                <div className="flex flex-col items-center gap-3">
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
              </div>
            )}
          </Section>
        </div>
      </div>

      {/* Cashflow chart */}
      <Section id="cashflow-heading" title={t("cashflow")}>
        <div>
          {isLoadingAccountsCashflowData &&
          !isAccountsCashflowPlaceholderData ? (
            <div className="flex h-75 items-center justify-center">
              <Spinner />
            </div>
          ) : accountsCashflowData?.cashflow &&
            accountsCashflowData.cashflow.length > 0 ? (
            <AccountsCashflowChart
              currencyCode={accountsCashflowData.completeness?.currencyCode}
              data={accountsCashflowData.cashflow}
            />
          ) : (
            <div className="flex h-50 items-center justify-center">
              <p className="text-muted-foreground text-sm">
                {t("empty-chart-description")}
              </p>
            </div>
          )}
        </div>
      </Section>

      {/* Modals */}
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
      <footer className="order-last">
        {/* § 9 rule 6. A total summed from bank connections with no "as of"
            invites the reader to assume it is live. The timestamp is the
            *oldest* sync in the set, because the total is only as current as
            its stalest component. */}
        {accountsFreshness ? (
          <DataProvenance
            className="mt-1.5"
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
      </footer>
    </div>
  );
}
