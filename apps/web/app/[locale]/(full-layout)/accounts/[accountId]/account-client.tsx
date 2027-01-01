"use client";

import { firstShortfall } from "@wondermoney/shared/account-shortfall";
import { startOfDay, subDays } from "date-fns";
import { Eye, Lock, Pencil, Plus, RefreshCw, Users } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { DateRange } from "react-day-picker";

import { accountDisplayBalance } from "@/components/account/AccountBalance";
import { AccountBankUnavailable } from "@/components/account/AccountBankUnavailable";
import AccountEditSheet from "@/components/account/AccountEditSheet";
import AccountForecastCallout from "@/components/account/AccountForecastCallout";
import { AccountMark } from "@/components/account/AccountMark";
import { AccountRecalculateDialog } from "@/components/account/AccountRecalculateDialog";
import AccountTransactionAddModal from "@/components/account/AccountTransactionAddModal";
import AccountTransactionImportModal from "@/components/account/AccountTransactionImportModal";
import AccountTransactionsTable from "@/components/account/AccountTransactionsTable";
import { BalanceAsOf } from "@/components/account/BalanceAsOf";
import CreditCardStatements from "@/components/account/CreditCardStatements";
import CreditCardStatementSummary from "@/components/account/CreditCardStatementSummary";
import { EmptyAccountActions } from "@/components/account/EmptyAccountActions";
import { ExpectedBalance } from "@/components/account/ExpectedBalance";
import { FirstTransactionsActions } from "@/components/account/FirstTransactionsActions";
import { ForecastShortfall } from "@/components/account/ForecastShortfall";
import ProjectedTransactions from "@/components/account/ProjectedTransactions";
import { useStatementImportAvailable } from "@/components/account/StatementImportFlow";
import { clampSyncedAt } from "@/components/account/sync-time";
import CardInstallments from "@/components/installments/CardInstallments";
import {
  PageActionsMenu,
  useImportTransactionsAction,
} from "@/components/layout/PageActionsMenu";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { DataProvenance } from "@/components/ui/DataProvenance";
import { FxStatusBadge } from "@/components/ui/FxStatusBadge";
import { Link } from "@/components/ui/Link";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import {
  LEAD_CHART_CLASS,
  LeadStat,
  PageLeadSkeleton,
} from "@/components/ui/PageLead";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import {
  canEditAccount,
  readOnlyAccountKeys,
} from "@/lib/account/account-access";
import { accountEditSheetProps } from "@/lib/account/account-edit-sheet-props";
import { aggregateMetrics } from "@/lib/account/accounts-metrics";
import { hasRealTransaction } from "@/lib/account/real-transactions";
import type { GetAccountResponse } from "@/lib/api/account/useAccount";
import useAccount from "@/lib/api/account/useAccount";
import type { GetAccountForecastResponse } from "@/lib/api/account/useAccountForecast";
import useAccountForecast from "@/lib/api/account/useAccountForecast";
import useAccountMetrics from "@/lib/api/account/useAccountMetrics";
import type { GetAccountsResponse } from "@/lib/api/account/useAccounts";
import useAccounts from "@/lib/api/account/useAccounts";
import type { GetAccountsMetricsResponse } from "@/lib/api/account/useAccountsMetrics";
import type { GetAccountTransactionsResponse } from "@/lib/api/account/useAccountTransactions";
import useAccountTransactions from "@/lib/api/account/useAccountTransactions";
import useBalanceSeries from "@/lib/api/account/useBalanceSeries";
import type { Transaction } from "@/lib/api/account/useTransactions";
import type { GetConfigsResponse } from "@/lib/api/configs/useConfigs";
import useConfigs from "@/lib/api/configs/useConfigs";
import {
  useConfirmedFeature,
  useInstanceKnown,
} from "@/lib/api/instance/useInstance";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import { classifyAppError } from "@/lib/errors/app-error";
import { accountFxView } from "@/lib/fx/fx-status";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useStaysOpen, useWriterForm } from "@/lib/household/useStaysOpen";
import { serverSeed } from "@/lib/query/server-seed";

// Code-split heavy chart component
const AccountBalanceChart = dynamic(
  () => import("@/components/account/AccountBalanceChart"),
  { loading: () => <Skeleton className={LEAD_CHART_CLASS} /> },
);

/** The days the account's balance chart covers, up to today. */
const BALANCE_CHART_DAYS = 90;

// ---------- Main Component ----------

interface AccountClientProps {
  accountId: number;
  serverRenderedAt: number;
  initialAccountData: GetAccountResponse;
  initialAccountsData: GetAccountsResponse;
  initialTransactionsData: GetAccountTransactionsResponse;
  initialConfigsData: GetConfigsResponse;
  initialAccountMetricsData: GetAccountsMetricsResponse;
  initialForecastData: GetAccountForecastResponse;
  /** `?tab=statements` opens a credit card's statements tab (the reminder email links there). */
  initialTab?: string;
  /**
   * `?start=add` or `?start=import` opens adding a transaction or importing a statement, where the
   * viewer may change the account (the activation email links an empty account's page with it).
   */
  initialStart?: string;
}

export default function AccountClient({
  accountId,
  serverRenderedAt,
  initialAccountData,
  initialAccountsData,
  initialTransactionsData,
  initialConfigsData,
  initialAccountMetricsData,
  initialForecastData,
  initialTab,
  initialStart,
}: AccountClientProps) {
  const t = useTranslations();

  const {
    data: accountsData,
    error: accountError,
    isLoading: isLoadingAccountsData,
    refetch: refetchAccount,
  } = useAccount(accountId, serverSeed(initialAccountData, serverRenderedAt));
  const {
    data: accountsListData,
    isError: accountsListError,
    isLoading: isLoadingAccountsList,
    refetch: refetchAccounts,
  } = useAccounts(serverSeed(initialAccountsData, serverRenderedAt));

  const { data: transactionsData, isLoading: isLoadingTransactionsData } =
    useAccountTransactions(
      { accountId },
      {
        enabled: !!accountId && !Number.isNaN(accountId),
        ...serverSeed(initialTransactionsData, serverRenderedAt),
      },
    );

  // The balance chart: the account's daily balance over its window, in one request. The start is
  // fixed for the page's life: a fresh date on each render would make a new query each time.
  const [balanceChartFrom] = useState(() =>
    startOfDay(subDays(new Date(), BALANCE_CHART_DAYS)),
  );
  const balanceSeriesRequest = useMemo(
    () => ({ accountId, fromDate: balanceChartFrom }),
    [accountId, balanceChartFrom],
  );
  const balanceChart = useBalanceSeries(balanceSeriesRequest, {
    enabled: !!accountId && !Number.isNaN(accountId),
  });

  const transactionsForTable = useMemo(
    () => transactionsData?.transactions.slice(0, 5),
    [transactionsData?.transactions],
  );

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs(
    serverSeed(initialConfigsData, serverRenderedAt),
  );

  const isLoading = isLoadingTransactionsData || isLoadingConfigs;
  // A manual account's list opens with its synthetic opening balance (a negative key): until a
  // real transaction is there, the section still offers the first ones. A bank-linked account
  // shows the same row before its first sync, which would bring rows typed by hand in again.
  const hasRealTransactions = hasRealTransaction(
    transactionsData?.transactions,
  );
  const importAvailable = useStatementImportAvailable();
  const instanceKnown = useInstanceKnown();
  const { canWrite } = useHouseholdWriteAccess();
  const bankReviewAvailable = useConfirmedFeature(
    (features) =>
      features.bankSync &&
      features.bankSyncProviders?.includes("enable_banking") === true,
  );

  const {
    data: accountMetricsData,
    isLoading: isLoadingAccountMetricsData,
    isPlaceholderData: isAccountMetricsPlaceholderData,
  } = useAccountMetrics(accountId, {
    enabled: !!accountId && !Number.isNaN(accountId),
    ...serverSeed(initialAccountMetricsData, serverRenderedAt),
  });

  const forecastDays = 30;
  const { data: forecastData, isError: forecastError } = useAccountForecast(
    { accountKeys: [accountId], days: forecastDays },
    {
      enabled: !!accountId && !Number.isNaN(accountId),
      ...serverSeed(initialForecastData, serverRenderedAt),
    },
  );
  const accountForecast =
    forecastData?.accounts.find((series) => series.accountKey === accountId) ??
    null;

  // Table stuff
  const [transactionDateRange, setTransactionDateRange] = useState<
    DateRange | undefined
  >({ from: startOfDay(subDays(new Date(), 60)), to: startOfDay(new Date()) });

  // A credit card's page splits into Overview and Statements; the reminder email links straight
  // to the statements tab.
  const [activeTab, setActiveTab] = useState(
    initialTab === "statements" ? "statements" : "overview",
  );

  // The transaction whose details are open: a row of the list, or an entry of the expected balance.
  const [inspectedTransaction, setInspectedTransaction] =
    useState<Transaction | null>(null);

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
  const importAction = useImportTransactionsAction(openImportTransactionModal);

  // The same two dialogs as the account's row in the accounts list, mounted per use.
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isRecalculateOpen, setIsRecalculateOpen] = useState(false);

  const loadedAccount = accountsData?.account;
  // One set per account read: a new one makes the table rebuild its rows, under an open row's focus.
  const readOnlyKeys = useMemo(
    () => loadedAccount && readOnlyAccountKeys([loadedAccount]),
    [loadedAccount],
  );
  const listedAccount = accountsListData?.accounts.find(
    (candidate) => candidate.accountKey === loadedAccount?.accountKey,
  );
  const writableOpenAccount = Boolean(
    loadedAccount &&
    listedAccount &&
    canEditAccount(loadedAccount) &&
    !listedAccount.closed,
  );

  // An open account added by hand with no transaction of its own yet: the page lists the ways to
  // fill it (import, add, or connect the bank instead), to someone who may change it. An account
  // that holds an investment portfolio has started, so the portfolios are asked for only then, and
  // the list waits for their answer (shown anyway if they cannot be read).
  const emptyManualCandidate =
    writableOpenAccount &&
    listedAccount?.source === "manual" &&
    Boolean(transactionsData) &&
    !hasRealTransactions;
  const portfolios = usePortfolios({ enabled: emptyManualCandidate });
  const holdsPortfolio = portfolios.data?.portfolios.some(
    (portfolio) =>
      portfolio.accountLink?.accountKey === loadedAccount?.accountKey,
  );
  const emptyManualAccount =
    emptyManualCandidate &&
    (portfolios.isSuccess ? !holdsPortfolio : portfolios.isError);

  // A link can open adding a transaction or a statement import straight away, once the account
  // has loaded and only where the viewer may change it and it is open; the parameter then leaves
  // the address, so a reload does not open it again.
  const [startHandled, setStartHandled] = useState(!initialStart);
  if (
    !startHandled &&
    loadedAccount &&
    accountsListData &&
    (initialStart !== "import" || instanceKnown)
  ) {
    setStartHandled(true);
    if (writableOpenAccount) {
      if (initialStart === "add") setIsAddManualTransactionOpen(true);
      else if (initialStart === "import" && importAvailable)
        setIsImportTransactionModalOpen(true);
    }
  }
  useEffect(() => {
    if (!startHandled || !initialStart) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("start")) return;
    url.searchParams.delete("start");
    window.history.replaceState(null, "", url);
  }, [startHandled, initialStart]);

  const staysOpen = useStaysOpen(
    isAddManualTransactionModalOpen ||
      isImportTransactionModalOpen ||
      isEditOpen ||
      isRecalculateOpen,
    canEditAccount(loadedAccount),
  );
  const showEdit = useWriterForm(isEditOpen);
  const showRecalculate = useWriterForm(isRecalculateOpen);

  if (isLoadingAccountsData || isLoadingAccountsList) {
    return <PageLeadSkeleton />;
  }

  // A refetch can revoke access while React Query still holds the old detail.
  const failure = classifyAppError(accountError);
  if (
    !accountsData ||
    failure === "auth" ||
    failure === "not-found" ||
    (accountsListData && !listedAccount)
  ) {
    return (
      <DataLoadError
        error={accountError}
        onRetry={() => void Promise.all([refetchAccount(), refetchAccounts()])}
      />
    );
  }
  const account = accountsData.account;
  // This is a read of the same visible projections, including for a view-only member.
  const shortfall =
    !accountError &&
    !accountsListError &&
    listedAccount &&
    !listedAccount.closed &&
    !forecastError &&
    forecastData &&
    accountForecast
      ? firstShortfall(account, forecastData, accountForecast)
      : null;
  const transactionAccount = accountsListData?.accounts.find(
    (candidate) => candidate.accountKey === account.accountKey,
  );
  const accountName = account.accountName ?? t("unknown");
  // Shared to view only (or a household viewer): the page shows everything and changes nothing.
  const canEdit = canEditAccount(account);
  // `?? t("unknown")` printed "Unknown" under the title of every manual
  // account — a placeholder posing as a fact about the bank. A manual account
  // has no institution; the honest rendering is no line at all. § 9 rule 4.
  const institutionName =
    account.accountFinancialInstitutionKey?.displayName ?? null;
  // With no exchange rate the balance is shown in the account's own currency,
  // marked "Not converted", and there is no second figure to show.
  const fx = accountFxView(account);
  const isMultiCurrency =
    account.accountOwnerAppuserKey.currencyKey.code !==
      account.currencyKey.code && fx.status !== "missing";
  const currency = account.accountOwnerAppuserKey.currencyKey.code;
  const { value: primaryBalance, currency: balanceCurrency } = isMultiCurrency
    ? accountDisplayBalance(account)
    : { value: account.balance, currency: account.currencyKey.code };

  const metricsAgg = accountMetricsData?.metrics.length
    ? aggregateMetrics(accountMetricsData.metrics)
    : null;
  const metricsCurrency = accountMetricsData?.currencyCode ?? currency;
  const loadingMetrics =
    isLoadingAccountMetricsData && !isAccountMetricsPlaceholderData;

  const loadedEntry = (transactionKey: number) =>
    transactionsData?.transactions.find(
      (transaction) => transaction.transactionKey === transactionKey,
    );

  const overviewSections = (
    <>
      {/* Credit card statement */}
      {account.creditCard ? (
        <CreditCardStatementSummary
          accountKey={account.accountKey}
          creditCard={account.creditCard}
          currency={account.currencyKey.code}
        />
      ) : null}

      {/* A card's purchases in installments: what is still to be charged, its plans and the
          rows that look like one. */}
      {account.creditCard ? (
        <CardInstallments
          accountKey={account.accountKey}
          currency={account.currencyKey.code}
          categories={configsData?.categories ?? []}
          readOnly={!canEdit}
        />
      ) : null}

      {/* Recent transactions */}
      <Section
        id="last-transactions-heading"
        title={t("last-transactions")}
        aside={
          <Link
            href={`/accounts/${accountId}/transactions`}
            className="text-primary text-sm font-medium no-underline hover:underline"
          >
            {t("view-all")}
          </Link>
        }
      >
        <div>
          {isLoading ? (
            <RowsSkeleton rows={5} />
          ) : transactionsData?.transactions &&
            transactionsData.transactions.length > 0 ? (
            <div className="flex flex-col gap-4">
              <ProjectedTransactions
                occurrences={accountForecast?.projected ?? []}
                installments={accountForecast?.projectedInstallments ?? []}
              />
              <AccountTransactionsTable
                layout="ledger"
                transactions={transactionsForTable ?? []}
                loadedTransactions={transactionsData.transactions}
                inspectedTransaction={inspectedTransaction}
                onInspectedTransactionChange={setInspectedTransaction}
                categories={configsData?.categories ?? []}
                withAccountFilter={false}
                withAccountName={false}
                withFilters={false}
                withPagination={false}
                sticky={false}
                readOnlyAccountKeys={readOnlyKeys}
                transactionDateRange={transactionDateRange}
                setTransactionDateRange={(dataRange) =>
                  setTransactionDateRange(dataRange)
                }
              />
            </div>
          ) : (
            <div className="flex flex-col items-start gap-4">
              <p className="text-muted-foreground text-sm">
                {t("empty-transactions-description")}
              </p>
              {!emptyManualAccount && canEdit && transactionAccount ? (
                <FirstTransactionsActions
                  onAdd={openAddManualTransactionModal}
                  onImport={openImportTransactionModal}
                />
              ) : null}
            </div>
          )}
        </div>
      </Section>
    </>
  );

  const isCreditCard = Boolean(account.creditCard);

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      {/* One header for the object, replacing a name-only header plus a
          separate "Account balance" card below it — the figure a person opens
          this page to see was the third thing on it, boxed on its own.
          § 9 ObjectHeader. */}
      <ObjectHeader
        backHref="/accounts"
        backLabel={t("accounts")}
        title={accountName}
        icon={<AccountMark account={account} label={accountName} />}
        subtitle={institutionName}
        badges={
          <>
            {account.isPrivate && (
              <span className="text-muted-foreground border-border flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                <Lock className="size-3" />
                {t("account-private")}
              </span>
            )}
            {!canEdit && (
              <span className="text-muted-foreground border-border flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                <Eye className="size-3" />
                {t("accountSharing.view-only")}
              </span>
            )}
            {!account.isOwnedByViewer && account.ownerFirstName && (
              <span className="text-muted-foreground flex items-center gap-1 text-xs">
                <Users className="size-3" />
                {t("shared-by", { name: account.ownerFirstName })}
              </span>
            )}
            <FxStatusBadge
              view={fx}
              originalCurrency={account.currencyKey.code}
            />
          </>
        }
        value={primaryBalance}
        currency={balanceCurrency}
        valueLabel={t("account-balance")}
        secondaryValue={isMultiCurrency ? account.balance : undefined}
        secondaryCurrency={account.currencyKey.code}
        provenance={
          account.balanceDerivedAt || account.bankUnavailableSince ? (
            <div className="flex flex-col gap-1">
              <AccountBankUnavailable
                bankUnavailableSince={
                  account.source === "open_banking"
                    ? account.bankUnavailableSince
                    : null
                }
                canReview={
                  accountsData.canReviewBankConnection === true &&
                  !accountError &&
                  bankReviewAvailable &&
                  canWrite &&
                  !!listedAccount &&
                  !listedAccount.closed &&
                  !account.closed
                }
              />
              <BalanceAsOf
                balanceDerivedAt={account.balanceDerivedAt}
                refreshedAt={account.refreshedAt}
              />
            </div>
          ) : undefined
        }
        note={
          <>
            <ExpectedBalance
              account={account}
              inOwnerCurrency={isMultiCurrency}
              canOpenEntry={(key) => loadedEntry(key) !== undefined}
              onOpenEntry={(key) => {
                // The list, with the details it opens, is on a card's first tab.
                setActiveTab("overview");
                setInspectedTransaction(loadedEntry(key) ?? null);
              }}
            />
            {emptyManualAccount && (!isCreditCard || activeTab === "overview") ? (
              <EmptyAccountActions
                key={accountId}
                covered={isImportTransactionModalOpen || isAddManualTransactionModalOpen}
                onAdd={openAddManualTransactionModal}
                onImport={openImportTransactionModal}
              />
            ) : null}
          </>
        }
        stats={
          loadingMetrics ? (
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
          ) : undefined
        }
        statsNote={
          metricsAgg ? (
            <>
              <p className="text-muted-foreground text-xs">
                {t("current-month")}
              </p>
              <UnconvertedAmountsNotice
                className="text-xs"
                completeness={accountMetricsData?.completeness}
              />
            </>
          ) : undefined
        }
        aside={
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
              <>
                <AccountBalanceChart
                  compact
                  className={`${LEAD_CHART_CLASS} aspect-auto w-full`}
                  currencyCode={balanceChart.data.currencyCode}
                  forecast={
                    accountForecast
                      ? {
                          currency: accountForecast.currency,
                          points: accountForecast.points,
                        }
                      : null
                  }
                  points={balanceChart.data.points}
                />
                {accountForecast ? (
                  <div className="mt-3">
                    <AccountForecastCallout
                      days={forecastDays}
                      series={accountForecast}
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                {t("empty-chart-description")}
              </p>
            )}
            {shortfall && accountForecast ? (
              <ForecastShortfall
                key={shortfall.revision}
                series={accountForecast}
                shortfall={shortfall}
              />
            ) : null}
            {/* With no exchange rate the account cannot be drawn in the viewer's currency. */}
            <UnconvertedAmountsNotice
              className="mt-3"
              completeness={balanceChart.data?.completeness}
            />
          </section>
        }
        actions={
          transactionAccount && (canEdit || staysOpen) ? (
            <>
              <PageActionsMenu
                actions={[
                  importAction,
                  canWrite
                    ? {
                        icon: Pencil,
                        label: t("edit"),
                        onSelect: () => setIsEditOpen(true),
                      }
                    : null,
                  canWrite
                    ? {
                        icon: RefreshCw,
                        label: t("accountRecalculate.menu-item"),
                        onSelect: () => setIsRecalculateOpen(true),
                      }
                    : null,
                ]}
              />
              <AccountTransactionImportModal
                isOpen={isImportTransactionModalOpen}
                setOpen={setIsImportTransactionModalOpen}
                accounts={[transactionAccount]}
                trigger={null}
              />
              <AccountTransactionAddModal
                isOpen={isAddManualTransactionModalOpen}
                setOpen={setIsAddManualTransactionOpen}
                accounts={[transactionAccount]}
                trigger={
                  <ToolbarAction
                    label={t("add-transaction")}
                    icon={<Plus className="size-4" />}
                  />
                }
              />
              {showEdit ? (
                <AccountEditSheet
                  {...accountEditSheetProps(transactionAccount)}
                  isOpen
                  onOpenChange={setIsEditOpen}
                />
              ) : null}
              {showRecalculate ? (
                <AccountRecalculateDialog
                  accountKey={transactionAccount.accountKey}
                  accountName={accountName}
                  onClose={() => setIsRecalculateOpen(false)}
                />
              ) : null}
            </>
          ) : null
        }
      />

      {isCreditCard ? (
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="self-start">
            <TabsTrigger value="overview">
              {t("credit-card-overview")}
            </TabsTrigger>
            <TabsTrigger value="statements">
              {t("credit-card-statements")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="overview">
            <div className="flex flex-col gap-8 sm:gap-12">
              {overviewSections}
            </div>
          </TabsContent>
          <TabsContent value="statements">
            <CreditCardStatements
              accountKey={account.accountKey}
              currency={account.currencyKey.code}
            />
          </TabsContent>
        </Tabs>
      ) : (
        overviewSections
      )}
      <footer className="order-last">
        <DataProvenance
          updatedAt={clampSyncedAt(
            account.syncStatus?.lastSyncedAt ?? account.refreshedAt,
          )}
          isStale={
            account.syncStatus?.staleness === "stale" ||
            account.syncStatus?.staleness === "very_stale"
          }
          label={(time) => t("provenance-balances-updated", { time })}
        />
      </footer>
    </div>
  );
}
