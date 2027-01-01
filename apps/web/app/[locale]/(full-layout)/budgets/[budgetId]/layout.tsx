"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import BankAccountSyncStatusBanner from "@/components/account/BankAccountSyncStatusBanner";
import BankConnectionResultNotice from "@/components/account/BankConnectionResultNotice";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import BudgetAccountSelectModal from "@/components/budget/BudgetAccountSelectModal";
import BudgetEditModal from "@/components/budget/BudgetEditModal";
import { PersonalBudgetLabel } from "@/components/budget/PersonalBudgetLabel";
import { PageActionsMenu } from "@/components/layout/PageActionsMenu";
import { BudgetsMonthlyViewOnboarding } from "@/components/onboarding/BudgetsMonthlyViewOnboarding";
import { BudgetsYearlyViewOnboarding } from "@/components/onboarding/BudgetsYearlyViewOnboarding";
import { Link } from "@/components/ui/Link";
import { Spinner } from "@/components/ui/Spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useBankConnectionResult } from "@/lib/account/useBankConnectionResult";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import useAccounts from "@/lib/api/account/useAccounts";
import useBudget from "@/lib/api/budget/useBudget";
import useBudgetAccounts from "@/lib/api/budget/useBudgetAccounts";
import useEditBudgetTemplateAccounts from "@/lib/api/budget/useEditBudgetTemplateAccounts";
import { budgetYearViewMonth } from "@/lib/budget/period";
import { budgetVisibilityOf } from "@/lib/budget/visibility";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useWriterForm } from "@/lib/household/useStaysOpen";
import {
  invalidateAccounts,
  invalidateBudgets,
} from "@/lib/utils/queryInvalidation";

export default function BudgetLayout({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams<{
    budgetId: string;
    year: string;
    month?: string;
  }>();

  const budgetKey = Number(params.budgetId);
  const year = Number(params.year);

  // Back from a bank connection this budget started.
  const bankConnection = useBankConnectionResult();

  // The month a month page chose; the switch back to Month keeps it.
  const [chosenMonth, setChosenMonth] = useState(
    params.month ? Number(params.month) : undefined,
  );
  const [accountSelectModalIsOpen, setAccountSelectModalIsOpen] =
    useState(false);
  const [accountAddOfflineModalIsOpen, setAccountAddOfflineModalIsOpen] =
    useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const showEdit = useWriterForm(isEditOpen);
  const { canWrite } = useHouseholdWriteAccess();
  const [accountAddSyncModalIsOpen, setAccountAddSyncModalIsOpen] =
    useState(false);

  // Follow the month in the URL (adjusted during render, not in an effect).
  const [prevParamsMonth, setPrevParamsMonth] = useState(params.month);
  if (params.month !== prevParamsMonth) {
    setPrevParamsMonth(params.month);
    if (params.month) setChosenMonth(Number(params.month));
  }

  const { data: budgetData, isLoading: isLoadingBudget } = useBudget(
    budgetKey,
    { enabled: !!budgetKey, staleTime: 0 },
  );
  const { data: accountsData, isLoading: isLoadingAccountsData } =
    useAccounts();
  const { data: budgetAccounts, isLoading: isLoadingBudgetAccounts } =
    useBudgetAccounts(budgetKey, { enabled: !!budgetKey });

  // Landing on the year page, the selected month is the current budget month
  // when this is its year (the start day decides which), else today's calendar
  // month. The switch to Month shows only once the budget has loaded.
  const selectedMonth =
    chosenMonth ??
    budgetYearViewMonth(year, budgetData?.budget.periodStartDay);

  const queryClient = useQueryClient();
  const editBudgetAccountsMutation = useEditBudgetTemplateAccounts();

  const handledSuccessRef = useRef(false);

  // A new bank's accounts exist once the connection succeeded; offer to add
  // them to this budget.
  useEffect(() => {
    if (bankConnection !== "success" || handledSuccessRef.current) return;
    handledSuccessRef.current = true;

    void (async () => {
      await invalidateAccounts(queryClient);
      setAccountSelectModalIsOpen(true);
    })();
  }, [bankConnection, queryClient]);

  const navigateToYearView = () => {
    router.push(`/budgets/${budgetKey}/${year}`, undefined);
  };

  const navigateToMonthView = () => {
    router.push(`/budgets/${budgetKey}/${year}/${selectedMonth}`);
  };

  const updateBudgetAccounts = async (accountKeys: number[]) => {
    await editBudgetAccountsMutation.mutateAsync(
      { budgetKey, accountKeys },
      {
        onSuccess: async () => {
          // The month/year budget pages fetch their category totals as
          // Server Component props (see budget-month-client.tsx /
          // budget-year-client.tsx), not via React Query, so invalidating the
          // client cache alone never touches that data. router.refresh()
          // re-runs the Server Component fetch so the "Remaining this month" /
          // per-category totals reflect the newly linked accounts without a
          // full page reload.
          await invalidateBudgets(queryClient, {
            refresh: () => router.refresh(),
          });
          setAccountSelectModalIsOpen(false);
          toast.success(t("toast-link-budget-accounts-success"));
        },
        onError: () => {
          toast.success(t("toast-link-budget-accounts-error"));
        },
      },
    );
  };

  const onAccountsSelected = async (accountKeys: number[]) => {
    await updateBudgetAccounts(accountKeys);
  };

  const onAddSyncAccountClick = () => {
    setAccountAddSyncModalIsOpen(true);
    setAccountSelectModalIsOpen(false);
  };

  const onAddOfflineAccountClick = () => {
    setAccountAddOfflineModalIsOpen(true);
    setAccountSelectModalIsOpen(false);
  };

  const closeAccountAddOfflineModal = () => {
    setAccountAddOfflineModalIsOpen(false);
  };
  // The new account opens on its own page, which offers its first transactions. The dialog has
  // already refreshed the account list, so this budget's account picker lists it on return.
  const openCreatedAccount = useOpenCreatedAccount();

  const closeAccountAddSyncModal = () => {
    setAccountAddSyncModalIsOpen(false);
  };

  return (
    <>
      {bankConnection === "error" ? (
        <div className="my-2">
          <BankAccountSyncStatusBanner
            onRetryBankConnection={onAddSyncAccountClick}
            onAddAccountManually={onAddOfflineAccountClick}
          />
        </div>
      ) : bankConnection === "no_accounts" ? (
        <div className="my-2">
          <BankConnectionResultNotice result="no_accounts" />
        </div>
      ) : bankConnection === "success" ? (
        <ExistingAccountOffers className="my-2" />
      ) : null}
      {!budgetData || isLoadingBudget ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Link
                href="/budgets"
                className="text-muted-foreground hidden text-base font-normal lg:inline"
              >
                {t("navigation.budgets")}
              </Link>
              <span aria-hidden="true" className="text-muted-foreground hidden lg:inline">
                /
              </span>
              <h1 className="text-foreground text-base font-medium">
                {budgetData.budget.name}
              </h1>
              <PersonalBudgetLabel budget={budgetData.budget} variant="badge" />
              {params.month === undefined ? (
                <BudgetsYearlyViewOnboarding />
              ) : (
                <BudgetsMonthlyViewOnboarding />
              )}
            </div>
            <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
              <Tabs value={params.month !== undefined ? "month" : "year"}>
                <TabsList aria-label={t("view-by")}>
                  <TabsTrigger value="month" onClick={navigateToMonthView}>
                    {t("month")}
                  </TabsTrigger>
                  <TabsTrigger value="year" onClick={navigateToYearView}>
                    {t("year")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            {canWrite ? (
              <PageActionsMenu
                actions={[
                  {
                    label: t("edit"),
                    icon: Pencil,
                    onSelect: () => setIsEditOpen(true),
                  },
                ]}
              />
            ) : null}
            <BudgetAccountSelectModal
              isOpen={accountSelectModalIsOpen}
              isLoadingRequisition={isLoadingAccountsData}
              accounts={accountsData?.accounts}
              budgetAccounts={budgetAccounts?.accounts}
              budgetVisibility={budgetVisibilityOf(budgetData.budget)}
              setOpen={setAccountSelectModalIsOpen}
              onAddSyncAccountClick={onAddSyncAccountClick}
              onAddOfflineAccountClick={onAddOfflineAccountClick}
              onAccountsSelected={onAccountsSelected}
            />
            </div>
          </div>
          {budgetData.budget.description ? (
            <p className="text-muted-foreground max-w-prose text-sm">
              {budgetData.budget.description}
            </p>
          ) : null}
          {children}
            {showEdit ? (
              <BudgetEditModal
                isOpen
                onOpenChange={setIsEditOpen}
                budgetKey={budgetKey}
                budgetName={budgetData.budget.name}
                budgetDescription={budgetData.budget.description}
                periodStartDay={budgetData.budget.periodStartDay}
                rolloverCarriesOverspend={
                  budgetData.budget.rolloverCarriesOverspend
                }
                visibility={budgetData.budget.visibility}
                countsGoals={budgetData.budget.countsGoals}
                countsGoalsAutomatically={
                  budgetData.budget.countsGoalsAutomatically
                }
              />
            ) : null}
            <AccountAddOfflineModal
              isOpen={accountAddOfflineModalIsOpen}
              closeModal={closeAccountAddOfflineModal}
              onSuccess={openCreatedAccount}
            />
            <AccountAddSyncModal
              isOpen={accountAddSyncModalIsOpen}
              setOpen={closeAccountAddSyncModal}
              page={pathname}
            />
        </div>
      )}
    </>
  );
}
