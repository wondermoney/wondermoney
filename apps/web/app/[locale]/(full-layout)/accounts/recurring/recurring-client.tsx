"use client";

import { needsRecurringReview } from "@wondermoney/shared/recurring-review";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import { PageHeader } from "@/components/layout/PageHeader";
import { RecurringCategoryImpact } from "@/components/recurring/RecurringCategoryImpact";
import { RecurringChargeReviews } from "@/components/recurring/RecurringChargeReviews";
import { RecurringDetectionEmptyState } from "@/components/recurring/RecurringDetectionEmptyState";
import { RecurringEditSheet } from "@/components/recurring/RecurringEditSheet";
import { RecurringItemsTable } from "@/components/recurring/RecurringItemsTable";
import { RecurringLead } from "@/components/recurring/RecurringLead";
import { RecurringMonthCalendar } from "@/components/recurring/RecurringMonthCalendar";
import { RecurringNoAccountsEmptyState } from "@/components/recurring/RecurringNoAccountsEmptyState";
import { RecurringReviewQueue } from "@/components/recurring/RecurringReviewQueue";
import type { RecurringStatusBadgeLabels } from "@/components/recurring/RecurringStatusBadge";
import { RecurringUpcomingTimeline } from "@/components/recurring/RecurringUpcomingTimeline";
import DataLoadError from "@/components/ui/DataLoadError";
import { Section, SectionRow } from "@/components/ui/RuledSection";
import { readOnlyAccountKeys } from "@/lib/account/account-access";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import { track } from "@/lib/analytics/track";
import type { GetAccountsResponse } from "@/lib/api/account/useAccounts";
import useAccounts from "@/lib/api/account/useAccounts";
import type {
  GetRecurringItemsResponse,
  RecurringItem,
} from "@/lib/api/recurring/useRecurringItems";
import useRecurringItems from "@/lib/api/recurring/useRecurringItems";
import {
  useConfirmRecurring,
  useDismissRecurring,
  useUpdateRecurring,
} from "@/lib/api/recurring/useRecurringMutations";
import useRecurringOccurrences from "@/lib/api/recurring/useRecurringOccurrences";
import type { GetRecurringSummaryResponse } from "@/lib/api/recurring/useRecurringSummary";
import useRecurringSummary from "@/lib/api/recurring/useRecurringSummary";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { serverSeed } from "@/lib/query/server-seed";
import { getCategoryTranslationKey } from "@/lib/utils/categories";
import { normalizeFinancialLocale } from "@/lib/utils/formatCurrency";
import { midPhrase } from "@/lib/utils/midPhrase";
import { calendarDays, monthKey } from "@/lib/utils/recurring-calendar";
import { localCalendarDay } from "@/lib/utils/transaction-date";
import {
  useFormatCurrency,
  useFormatCurrencyForScreenReader,
} from "@/lib/utils/useFormatCurrency";

const isCurrencyCode = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z]{3}$/.test(value);

type RecurringAction = "confirm" | "dismiss" | "restore";

const formatRelativeDate = (
  value: string,
  formatter: Intl.RelativeTimeFormat,
  now: number,
) => {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;

  const differenceInSeconds = Math.min(0, Math.round((timestamp - now) / 1000));
  if (Math.abs(differenceInSeconds) < 60) {
    return formatter.format(differenceInSeconds, "second");
  }

  const differenceInMinutes = Math.round(differenceInSeconds / 60);
  if (Math.abs(differenceInMinutes) < 60) {
    return formatter.format(differenceInMinutes, "minute");
  }

  const differenceInHours = Math.round(differenceInMinutes / 60);
  if (Math.abs(differenceInHours) < 24) {
    return formatter.format(differenceInHours, "hour");
  }

  return formatter.format(Math.round(differenceInHours / 24), "day");
};

interface RecurringClientProps {
  fromBudget?: boolean;
  serverRenderedAt: number;
  initialAccountsData: GetAccountsResponse;
  initialRecurringItemsData: GetRecurringItemsResponse;
  initialRecurringSummaryData: GetRecurringSummaryResponse;
  referenceTime: number;
}

const emptyText = (message: string) => (
  <p className="text-muted-foreground text-sm">{message}</p>
);

export default function RecurringClient({
  fromBudget = false,
  serverRenderedAt,
  initialAccountsData,
  initialRecurringItemsData,
  initialRecurringSummaryData,
  referenceTime,
}: RecurringClientProps) {
  const locale = useLocale();
  const formatAmountSpoken = useFormatCurrencyForScreenReader();
  const formatAmountText = useFormatCurrency();
  const financialLocale = normalizeFinancialLocale(locale) ?? locale;
  const t = useTranslations("recurring");
  const tCommon = useTranslations();
  const [accountAddModalIsOpen, setAccountAddModalIsOpen] = useState(false);
  const [accountAddSyncModalIsOpen, setAccountAddSyncModalIsOpen] =
    useState(false);
  const [accountAddOfflineModalIsOpen, setAccountAddOfflineModalIsOpen] =
    useState(false);
  const relativeTimeFormatter = useMemo(
    () => new Intl.RelativeTimeFormat(financialLocale, { numeric: "auto" }),
    [financialLocale],
  );
  const [currentTime, setCurrentTime] = useState(referenceTime);
  const [visibleMonth, setVisibleMonth] = useState(() =>
    monthKey(new Date(referenceTime)),
  );
  const [selectedDay, setSelectedDay] = useState(() =>
    localCalendarDay(new Date(referenceTime)),
  );
  const todayDay = localCalendarDay(new Date(currentTime));
  const calendarRange = useMemo(() => {
    const days = calendarDays(visibleMonth);
    return { from: days[0]!, to: days[days.length - 1]! };
  }, [visibleMonth]);
  const occurrences = useRecurringOccurrences(
    calendarRange.from,
    calendarRange.to,
  );

  useEffect(() => {
    const updateCurrentTime = () => setCurrentTime(Date.now());
    const interval = window.setInterval(updateCurrentTime, 60_000);
    document.addEventListener("visibilitychange", updateCurrentTime);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", updateCurrentTime);
    };
  }, []);

  const accountsQuery = useAccounts(
    serverSeed(initialAccountsData, serverRenderedAt),
  );

  const itemsQuery = useRecurringItems(
    serverSeed(initialRecurringItemsData, serverRenderedAt),
    true,
  );
  const { data: recurringSummaryData } = useRecurringSummary(
    serverSeed(initialRecurringSummaryData, serverRenderedAt),
  );

  const confirmRecurringMutation = useConfirmRecurring();
  const dismissRecurringMutation = useDismissRecurring();
  const updateRecurringMutation = useUpdateRecurring();

  const accountsData = accountsQuery.data;
  const accounts = accountsData?.accounts ?? [];
  const noAccounts = accounts.length === 0;
  // A payment follows its account: someone who can only view the account changes nothing on it.
  const { canWrite } = useHouseholdWriteAccess();
  const readOnlyKeys = readOnlyAccountKeys(accounts);
  const canEditItem = (item: RecurringItem) =>
    canWrite &&
    !(item.accountKey && readOnlyKeys.has(item.accountKey.accountKey));
  const recurringItems = itemsQuery.data?.items ?? [];
  const reviewItems = recurringItems.filter(needsRecurringReview);
  const includedItems = recurringItems.filter(
    (item) =>
      item.status === "confirmed" ||
      (item.status === "candidate" && item.confidenceScore >= 90),
  );
  const reviewItemKeys = new Set(
    reviewItems.map((item) => item.recurringSeriesKey),
  );
  const tableItems = recurringItems.filter(
    (item) => !reviewItemKeys.has(item.recurringSeriesKey),
  );
  const recurringSummary =
    recurringSummaryData?.summary ?? recurringSummaryData;
  const lastChecked = recurringSummary?.lastDetectedAt
    ? formatRelativeDate(
        recurringSummary.lastDetectedAt,
        relativeTimeFormatter,
        currentTime,
      )
    : null;
  const summaryCurrencyTotals = recurringSummary?.currencyTotals;
  const summaryCurrencyCodes = summaryCurrencyTotals
    ? Object.keys(summaryCurrencyTotals).filter(isCurrencyCode)
    : [];
  const itemCurrencyCodes = Array.from(
    recurringItems.reduce((codes, item) => {
      if (isCurrencyCode(item.currency?.code)) codes.add(item.currency.code);
      return codes;
    }, new Set<string>()),
  );
  // A charge with no currency takes the page's only one, but not when the
  // summary counts it apart: its amount may be in any currency. Without a
  // summary, the charges themselves say so.
  const unknownTotals = summaryCurrencyTotals?.unknown;
  const hasUnknownCurrency = summaryCurrencyTotals
    ? unknownTotals != null &&
      (unknownTotals as { count?: unknown }).count !== 0
    : includedItems.some((item) => !isCurrencyCode(item.currency?.code));
  const currencyCode = hasUnknownCurrency
    ? undefined
    : summaryCurrencyCodes.length === 1
      ? summaryCurrencyCodes[0]
      : itemCurrencyCodes.length === 1
        ? itemCurrencyCodes[0]
        : undefined;
  const getCurrencyCode = useCallback(
    (item: (typeof recurringItems)[number]) =>
      isCurrencyCode(item.currency?.code) ? item.currency?.code : currencyCode,
    [currencyCode],
  );
  const getCategoryLabel = useCallback(
    (item: (typeof recurringItems)[number]) => {
      const category = item.category;
      if (!category) return t("uncategorized");
      return category.isSystemCategory
        ? tCommon(getCategoryTranslationKey(category.name))
        : category.name;
    },
    [t, tCommon],
  );
  const [pendingActions, setPendingActions] = useState<Set<string>>(
    () => new Set(),
  );

  const [editingKey, setEditingKey] = useState<number | null>(null);
  const editingItem = recurringItems.find(
    (item) => item.recurringSeriesKey === editingKey,
  );

  const openAccountAddModal = () => {
    setAccountAddModalIsOpen(true);
  };
  const setAccountAddModalOpen = (open: boolean) => {
    setAccountAddModalIsOpen(open);
  };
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

  const statusLabels: RecurringStatusBadgeLabels = {
    confirmed: t("confirmed"),
    detected: t("detected"),
    needsReview: t("needsReview"),
    paused: t("paused"),
    ended: t("ended"),
    dismissed: t("dismissed"),
  };

  const typeLabels = {
    subscription: t("subscription"),
    bill: t("bill"),
  } as const;

  const cadenceLabels = {
    weekly: t("weekly"),
    biweekly: t("biweekly"),
    monthly: t("monthly"),
    quarterly: t("quarterly"),
    yearly: t("yearly"),
  } as const;

  const handleRecurringAction = useCallback(
    async (
      recurringSeriesKey: number,
      action: RecurringAction,
      review = false,
    ) => {
      const actionKey = `${recurringSeriesKey}:${action}`;
      setPendingActions((current) => new Set(current).add(actionKey));
      try {
        switch (action) {
          case "confirm":
            await confirmRecurringMutation.mutateAsync(recurringSeriesKey);
            toast.success(t("confirmSuccess"));
            break;
          case "dismiss":
            await dismissRecurringMutation.mutateAsync(recurringSeriesKey);
            toast.success(t("dismissSuccess"));
            break;
          case "restore":
            await updateRecurringMutation.mutateAsync({
              recurringSeriesKey,
              // Not back for review: detection would rewrite what was corrected before.
              status: "confirmed",
            });
            toast.success(t("restoreSuccess"));
            break;
          default: {
            const exhaustiveAction: never = action;
            throw new TypeError(
              `Unsupported recurring action: ${exhaustiveAction}`,
            );
          }
        }
        if (fromBudget && review) {
          track("in_app_nudge_interacted", {
            nudge: "recurring_review",
            action: "completed",
          });
        }
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        const errorMessages = {
          confirm: t("confirmError"),
          dismiss: t("dismissError"),
          restore: t("restoreError"),
        } satisfies Record<RecurringAction, string>;
        toast.error(errorMessages[action]);
      } finally {
        setPendingActions((current) => {
          const next = new Set(current);
          next.delete(actionKey);
          return next;
        });
      }
    },
    [
      confirmRecurringMutation,
      dismissRecurringMutation,
      fromBudget,
      t,
      updateRecurringMutation,
    ],
  );

  const scrollToReview = useCallback(() => {
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches
      ? "auto"
      : "smooth";
    document
      .getElementById("recurring-review")
      ?.scrollIntoView({ behavior, block: "start" });
  }, []);

  const isItemPending = useCallback(
    (recurringSeriesKey: number) =>
      pendingActions.has(`${recurringSeriesKey}:confirm`) ||
      pendingActions.has(`${recurringSeriesKey}:dismiss`) ||
      pendingActions.has(`${recurringSeriesKey}:restore`),
    [pendingActions],
  );

  const calendar = (
    <Section id="recurring-calendar" title={t("calendar")}>
      {occurrences.isError && !occurrences.data ? (
        <DataLoadError
          error={occurrences.error}
          onRetry={() => void occurrences.refetch()}
        />
      ) : (
        <RecurringMonthCalendar
          month={visibleMonth}
          selectedDay={selectedDay}
          today={todayDay}
          items={occurrences.data?.items ?? []}
          installments={occurrences.data?.installments ?? []}
          isLoading={occurrences.isLoading}
          locale={financialLocale}
          onSelectDay={setSelectedDay}
          onMonthChange={setVisibleMonth}
          onToday={() => {
            setVisibleMonth(monthKey(new Date(currentTime)));
            setSelectedDay(todayDay);
          }}
          labels={{
            previousMonth: t("calendarPreviousMonth"),
            nextMonth: t("calendarNextMonth"),
            today: t("calendarToday"),
            emptyDay: t("calendarEmptyDay"),
            loading: t("calendarLoading"),
            paymentCount: (count) => t("paymentCount", { count }),
            installment: (number, count) =>
              tCommon("installments.badge-label", { number, count }),
            status: {
              due: t("calendarStatusDue"),
              overdue: t("calendarStatusOverdue"),
              paid: t("calendarStatusPaid"),
              projected: t("calendarStatusProjected"),
            },
          }}
        />
      )}
    </Section>
  );

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <AccountAddModal
        isOpen={accountAddModalIsOpen}
        setOpen={setAccountAddModalOpen}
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
      {editingItem ? (
        <RecurringEditSheet
          key={editingItem.recurringSeriesKey}
          item={editingItem}
          currencyCode={getCurrencyCode(editingItem)}
          onClose={() => setEditingKey(null)}
        />
      ) : null}

      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("title")}
          provenance={
            lastChecked ? (
              <p className="text-muted-foreground">
                {t("lastChecked", { time: lastChecked })}
              </p>
            ) : null
          }
        />

        {noAccounts ? (
          <RecurringNoAccountsEmptyState
            // The sample payments are in the viewer's own currency, as the accounts list names it.
            currencyCode={accountsData?.currencyCode}
            onAddAccount={openAccountAddModal}
            referenceTime={referenceTime}
          />
        ) : recurringItems.length === 0 ? (
          <RecurringDetectionEmptyState
            currencyCode={accountsData?.currencyCode}
            hasScanned={Boolean(recurringSummary?.lastDetectedAt)}
            referenceTime={currentTime}
          />
        ) : (
          <RecurringLead
            summary={recurringSummary}
            currencyCode={currencyCode}
            onReviewClick={scrollToReview}
            aside={
              includedItems.length > 0 ? (
                <section aria-labelledby="recurring-categories">
                  <h2
                    id="recurring-categories"
                    className="text-muted-foreground mb-4 text-sm"
                  >
                    {t("categoryImpact")}
                  </h2>
                  <RecurringCategoryImpact
                    items={includedItems}
                    currencyCode={currencyCode}
                    getCurrencyCode={getCurrencyCode}
                    locale={financialLocale}
                    labels={{
                      categoryLabel: getCategoryLabel,
                      paymentCount: (count) => t("paymentCount", { count }),
                      shareLabel: (percentage) =>
                        t("shareOfTotal", { percentage }),
                      uncategorizedLabel: t("uncategorized"),
                    }}
                  />
                </section>
              ) : undefined
            }
          />
        )}
      </div>

      {noAccounts ? null : recurringItems.length === 0 ? (
        calendar
      ) : (
        <>
          {reviewItems.length > 0 ? (
            // Below lg the top bar and its section tabs stay on screen and cover the first 100px.
            <div
              id="recurring-review"
              className="scroll-mt-[calc(env(safe-area-inset-top)+7.75rem)] lg:scroll-mt-6"
            >
              <Section
                id="recurring-review-heading"
                title={t("needsReview")}
                aside={reviewItems.length}
              >
                <RecurringReviewQueue
                  items={reviewItems}
                  currencyCode={currencyCode}
                  getCurrencyCode={getCurrencyCode}
                  locale={financialLocale}
                  onConfirm={(key) =>
                    handleRecurringAction(key, "confirm", true)
                  }
                  onDismiss={(key) =>
                    handleRecurringAction(key, "dismiss", true)
                  }
                  onEdit={setEditingKey}
                  canEditItem={canEditItem}
                  isItemPending={isItemPending}
                  labels={{
                    confirmAction: t("confirm"),
                    dismissAction: t("notRecurring"),
                    confirmActionLabel: (merchant) =>
                      t("confirmMerchant", { merchant }),
                    dismissActionLabel: (merchant) =>
                      t("notRecurringMerchant", { merchant }),
                    editAction: tCommon("edit"),
                    editActionLabel: (merchant) =>
                      t("editMerchant", { merchant }),
                    typeLabels,
                    cadenceLabels,
                    explainability: (item) => {
                      const fallbackAmount =
                        item.expectedAmount ??
                        item.averageAmount ??
                        item.lastAmount;

                      if (fallbackAmount == null)
                        return t("cadenceBasedEstimate");

                      const itemCurrencyCode =
                        item.currency?.code ?? currencyCode ?? "";
                      return (
                        <>
                          <span className="sr-only">
                            {t("usuallyPerCharge", {
                              amount: formatAmountSpoken(
                                fallbackAmount,
                                itemCurrencyCode,
                              ),
                            })}
                          </span>
                          <span aria-hidden="true">
                            {t("usuallyPerCharge", {
                              amount: formatAmountText(
                                fallbackAmount,
                                itemCurrencyCode,
                              ),
                            })}
                          </span>
                        </>
                      );
                    },
                    occurrenceCount: (count) => t("paymentsSeen", { count }),
                  }}
                />
              </Section>
            </div>
          ) : null}

          {!accountsQuery.isFetching &&
          !accountsQuery.isError &&
          !itemsQuery.isFetching &&
          !itemsQuery.isError ? (
            <RecurringChargeReviews
              items={recurringItems}
              accounts={accounts}
            />
          ) : null}

          <SectionRow>
            <Section id="recurring-upcoming" title={t("upcoming")}>
              <RecurringUpcomingTimeline
                items={includedItems}
                getCurrencyCode={getCurrencyCode}
                describe={(item) =>
                  `${typeLabels[item.type]}, ${midPhrase(cadenceLabels[item.cadence], locale)}`
                }
                referenceTime={currentTime}
                emptyState={emptyText(t("upcomingEmpty"))}
              />
            </Section>
            {calendar}
          </SectionRow>

          {tableItems.length > 0 ? (
            <Section id="recurring-all" title={t("allRecurringPayments")}>
              <RecurringItemsTable
                items={tableItems}
                getCategoryLabel={(item) =>
                  item.category
                    ? getCategoryLabel(item)
                    : midPhrase(t("uncategorized"), locale)
                }
                getCurrencyCode={getCurrencyCode}
                onConfirm={(key) => handleRecurringAction(key, "confirm")}
                onDismiss={(key) => handleRecurringAction(key, "dismiss")}
                onRestore={(key) => handleRecurringAction(key, "restore")}
                onEdit={setEditingKey}
                canEditItem={canEditItem}
                isItemPending={isItemPending}
                labels={{
                  merchant: t("merchant"),
                  amount: t("amount"),
                  frequency: t("frequency"),
                  nextExpected: t("nextExpected"),
                  lastPaid: t("lastPaid"),
                  actions: t("actions"),
                  confirmAction: t("confirm"),
                  dismissAction: t("notRecurring"),
                  markNotRecurringAction: t("markNotRecurring"),
                  restoreAction: t("restore"),
                  confirmActionLabel: (merchant) =>
                    t("confirmMerchant", { merchant }),
                  dismissActionLabel: (merchant) =>
                    t("notRecurringMerchant", { merchant }),
                  markNotRecurringActionLabel: (merchant) =>
                    t("markNotRecurringMerchant", { merchant }),
                  restoreActionLabel: (merchant) =>
                    t("restoreMerchant", { merchant }),
                  editAction: tCommon("edit"),
                  editActionLabel: (merchant) =>
                    t("editMerchant", { merchant }),
                  typeLabels,
                  cadenceLabels,
                  statusLabels,
                }}
              />
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}
