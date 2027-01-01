"use client";

import {
  type DashboardSectionId,
  mergeDashboardLayout,
} from "@wondermoney/shared/dashboard-layout";
import { normalizeOnboardingGoals, setupChecklist } from "@wondermoney/shared/onboarding-goals";
import { canPromoteReview } from "@wondermoney/shared/return-visit";
import { Plus, SlidersHorizontal } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Fragment, type ReactNode, useState } from "react";

import AccountsFreshness from "@/components/account/AccountsFreshness";
import { BankKeyWaitingCard, useBankKeyWaiting } from "@/components/activation/BankKeyWaitingCard";
import { FirstAnswer } from "@/components/activation/FirstAnswer";
import {
  NoAccountsCard,
  useNoAccountsCardShown,
} from "@/components/activation/NoAccountsCard";
import { SetupChecklistCard } from "@/components/activation/SetupChecklistCard";
import { WeeklySummary } from "@/components/activation/WeeklySummary";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import GoalCard from "@/components/goals/GoalCard";
import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { Button } from "@/components/ui/button";
import { SectionRow } from "@/components/ui/RuledSection";
import useAccounts from "@/lib/api/account/useAccounts";
import useBankingAlerts from "@/lib/api/banking/useBankingAlerts";
import useBudgetsFull from "@/lib/api/budget/useBudgetsFull";
import useGoals from "@/lib/api/goals/useGoals";
import useHousehold from "@/lib/api/household/useHousehold";
import useNetWorth from "@/lib/api/net-worth/useNetWorth";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import { useUnfinishedImport } from "@/lib/api/transaction-import/useUnfinishedImport";
import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { balanceSheet } from "@/lib/home/month-overview";
import { useReturnVisit } from "@/lib/home/ReturnVisitProvider";
import type { MemberFilter } from "@/lib/household/member-attribution";
import { findMe } from "@/lib/household/permissions";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import type { MobileStoreLinks } from "@/lib/mobile-app/store-links";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";
import { useHydrated } from "@/lib/utils/useHydrated";

import { BalanceSheetSection } from "./BalanceSheetSection";
import { BankAlertsBanner } from "./BankAlertsBanner";
import { CashflowSection } from "./CashflowSection";
import { CreditCardsSection } from "./CreditCardsSection";
import { CustomizeHomeSheet } from "./CustomizeHomeSheet";
import { ImportResumeBanner } from "./ImportResumeBanner";
import { InsightsSection } from "./InsightsSection";
import { LatestTransactionsSection } from "./LatestTransactionsSection";
import { LegacyBankMigrationBanner } from "./LegacyBankMigrationBanner";
import { LoansSection } from "./LoansSection";
import { MobileCompanionCard } from "./MobileCompanionCard";
import { NetWorthHero } from "./NetWorthHero";
import { ReturnReview } from "./ReturnReview";
import { ThisMonthSection } from "./ThisMonthSection";
import { useChecklistTransactions } from "./useHomeTransactions";
import { WeeklyReview } from "./WeeklyReview";

const PortfolioTransactionAddModal = dynamic(
  () => import("@/components/portfolio/PortfolioTransactionAddModal"),
);

function FirstInvestment({ portfolioKey }: { portfolioKey: number }) {
  const [adding, setAdding] = useState(false);
  const t = useTranslations();
  return (
    <>
      <Button className="self-start" onClick={() => setAdding(true)}>
        <Plus aria-hidden />
        {t("add-transaction")}
      </Button>
      {adding && (
        <PortfolioTransactionAddModal
          isOpen
          setOpen={setAdding}
          defaultPortfolioId={String(portfolioKey)}
          trigger={null}
        />
      )}
    </>
  );
}

/** Leave the next action to the bank or import recovery banner while it is needed. */
function SpendingActivation({ onShown, latestVisible }: { onShown: (shown: boolean) => void; latestVisible: boolean }) {
  const household = useHousehold({ enabled: false });
  const accounts = useAccounts({ enabled: false });
  const role = household.data && findMe(household.data, null)?.role;
  const { waiting } = useBankKeyWaiting();
  const alerts = useBankingAlerts();
  const unfinished = useUnfinishedImport();
  if (waiting || alerts.isError || alerts.data?.alerts.length || unfinished.data) return null;
  return (
    <WeeklySummary homeBlocked={!latestVisible || !canPromoteReview(role, accounts.data?.accounts)}>
      <FirstAnswer onShown={onShown} />
    </WeeklySummary>
  );
}

/**
 * The ways in for a household with no accounts, then the activation checklist. While the card
 * offers them, the checklist leaves its own account row out, so the empty Home asks once.
 * With preview features on, the spending card stands above the checklist, each with its own way
 * to be put away, and the checklist leaves out the steps the card already shows.
 */
function HomeActivation({
  spending,
  returning,
  member,
  latestVisible,
  onboardingGoals,
  weekly,
}: {
  spending: boolean;
  returning: boolean;
  weekly?: Omit<Parameters<typeof WeeklyReview>[0], "setupPending">;
  onboardingGoals?: readonly string[];
  member: MemberFilter;
  latestVisible: boolean;
}) {
  const noAccountsCard = useNoAccountsCardShown();
  const { viewer: readOnly } = useHouseholdWriteAccess();
  const { data: accountsData, isSuccess: accountsLoaded } = useAccounts();
  const { data: portfoliosData } = usePortfolios();
  const { data: budgetsData } = useBudgetsFull();
  const hasTransactions = useChecklistTransactions(member, latestVisible);

  const { data: goals } = useGoals(
    { includeArchived: true },
    {
      enabled:
        !readOnly &&
        hasTransactions &&
        !!onboardingGoals?.includes("financial_freedom"),
    },
  );
  const { isDismissed } = useDismissibleActivation("setup-checklist");
  const [spendingShown, setSpendingShown] = useState(false);
  const accountCount = accountsData?.accounts?.length ?? 0;
  const portfolioCount = portfoliosData?.portfolios?.length ?? 0;
  const completed = {
    account: accountCount > 0,
    transactions: hasTransactions,
    card: accountsData?.accounts.some((a) => !!a.creditCard && !a.closed),
    goal: goals && goals.goals.length > 0,
    budget: budgetsData && budgetsData.budgets.length > 0,
    portfolio: portfoliosData && portfolioCount > 0,
  };

  const checklist = accountsLoaded && !readOnly ? (
    <SetupChecklistCard
      hasAccount={completed.account}
      hideAccountStep={noAccountsCard}
      hideStartSteps={spendingShown}
      hasTransactions={hasTransactions}
      onboardingGoals={onboardingGoals}
      hasCard={completed.card}
      hasGoal={completed.goal}
      hasBudget={completed.budget}
      hasPortfolio={completed.portfolio}
    />
  ) : null;
  const pending = setupChecklist(onboardingGoals, completed).steps.some((step) => !completed[step]);

  return (
    <>
      {spending && !readOnly && member === null && accountCount > 0 && !returning && (
        // A card of its own: 16px from the figures above it and the checklist below.
        <div className="my-2 empty:hidden">
          <SpendingActivation latestVisible={latestVisible} onShown={setSpendingShown} />
        </div>
      )}
      {checklist}
      {weekly && !spending && (
        <WeeklyReview
          {...weekly}
          setupPending={!isDismissed && pending}
        />
      )}
    </>
  );
}

type HomeSectionId = Exclude<DashboardSectionId, "net-worth">;

/** Sections that share a row when the second directly follows the first in the person's order. */
const PAIRS: readonly (readonly [HomeSectionId, HomeSectionId])[] = [
  ["latest-transactions", "this-month"],
  ["credit-cards", "loans"],
  ["loans", "credit-cards"],
];

/** The visible sections in the person's order, one or two to a row. */
function homeRows(ids: HomeSectionId[]): HomeSectionId[][] {
  const rows: HomeSectionId[][] = [];
  for (const id of ids) {
    const last = rows.at(-1);
    if (
      last?.length === 1 &&
      PAIRS.some(([first, second]) => first === last[0] && second === id)
    )
      last.push(id);
    else rows.push([id]);
  }
  return rows;
}

/**
 * The home screen. Net worth leads, with its trend, because it is the one
 * figure that sums up the household; the rest follow in the person's own order
 * (see `CustomizeHomeSheet`), and a hidden section is not rendered at all.
 *
 * The activation checklist, the bank alerts and the waiting bank key are not
 * sections: they appear when they have something to say (the first two keep
 * their own dismissal; the waiting key goes once it is activated or lapses).
 */
export function HomeOverview({ stores }: { stores?: MobileStoreLinks | null }) {
  // The activation checklist reads the browser's query cache: render it once
  // hydrated.
  const hydrated = useHydrated();
  const { data: accountsData } = useAccounts();
  const t = useTranslations("homeOverview.customize");
  const preferences = useUserPreferences();
  const returning = useReturnVisit();
  const catchingUp = returning?.offeredAt && returning.promoted;
  const [customizing, setCustomizing] = useState(false);
  const layout = mergeDashboardLayout(preferences.data?.dashboardLayout);
  // One member's (or Shared) home, from the URL's `member`. The budget month and loans stay the
  // household's: their figures come from endpoints that do not take the filter. The credit cards
  // narrow to the cards the member holds a part of, as the balance sheet counts them.
  const { filter: member } = useMemberFilter();
  // The no-accounts card offers the ways in, so the net worth's own "Add an account" steps aside.
  const noAccounts = useNoAccountsCardShown();
  const firstGoal = normalizeOnboardingGoals(
    preferences.data?.onboardingGoals,
  )[0];
  const worthQuery = useNetWorth({ enabled: noAccounts });
  const portfolioQuery = usePortfolios();
  const budgetQuery = useBudgetsFull();
  const planQuery = useGoals({}, { enabled: noAccounts });
  const { data: worth } = worthQuery;
  const { data: portfolios } = portfolioQuery;
  const { data: budgets } = budgetQuery;
  const { data: plans } = planQuery;
  // While these settle the fallback card can briefly precede a goal or disappear.
  const homeReady = [preferences, worthQuery, portfolioQuery, budgetQuery, planQuery]
    .every((query) => query.isSuccess);
  const sheet = noAccounts && worth ? balanceSheet(worth.netWorth) : null;
  const hasPortfolio = Boolean(portfolios?.portfolios.length);
  const hasBudget = Boolean(budgets?.budgets.length);
  const firstPlan = plans?.goals[0];
  const onlyPortfolio =
    portfolios?.portfolios.length === 1 ? portfolios.portfolios[0] : undefined;
  // An empty account list alone says nothing about a portfolio, manual assets or loans.
  const starting = hydrated && noAccounts && member === null;
  const noBalances =
    starting &&
    portfolios &&
    sheet?.isNetWorthKnown &&
    !sheet.own.length &&
    !sheet.owe.length;
  const empty =
    noBalances && budgets && plans && !hasPortfolio && !hasBudget && !firstPlan;
  const goalsCopy = useTranslations("goals");

  const latestVisible = layout.some(entry => entry.id === "latest-transactions" && !entry.hidden);
  const sections: Record<HomeSectionId, ReactNode> = {
    insights: <InsightsSection />,
    "this-month": <ThisMonthSection />,
    "credit-cards": <CreditCardsSection member={member} />,
    "balance-sheet": <BalanceSheetSection member={member} />,
    cashflow: <CashflowSection member={member} hideEmpty={noAccounts} />,
    loans: <LoansSection />,
    "latest-transactions": (
      <LatestTransactionsSection member={member} hideEmpty={noAccounts} />
    ),
  };

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      {hydrated ? <BankAlertsBanner /> : null}
      {hydrated ? <ImportResumeBanner /> : null}
      {hydrated ? <BankKeyWaitingCard /> : null}
      {hydrated ? <ExistingAccountOffers /> : null}
      {hydrated ? <LegacyBankMigrationBanner /> : null}

      <div className="flex flex-col gap-2">
        {!noBalances && (
          <NetWorthHero
            member={member}
            hideEmptyAction={hydrated && noAccounts}
            actions={
              <>
                <MemberFilterControl iconOnly />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("action")}
                  title={t("action")}
                  className="size-11"
                  onClick={() => setCustomizing(true)}
                >
                  <SlidersHorizontal
                    className="icon-action"
                    aria-hidden="true"
                  />
                </Button>
              </>
            }
          />
        )}
        {hydrated && returning?.offeredAt && !preferences.isPending ? (
          <ReturnReview visit={returning.visit} hidden={customizing || !latestVisible || preferences.isError || member !== null || noAccounts} />
        ) : null}
        {starting && onlyPortfolio?.balance === 0 && (
          <FirstInvestment portfolioKey={onlyPortfolio.portfolioKey} />
        )}
        {starting && firstPlan && (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">{goalsCopy("title")}</h2>
            <GoalCard goal={firstPlan} />
          </section>
        )}
        {/* Keep the dialogs mounted when saving the first account starts an import or card setup. */}
        {hydrated && (
          <NoAccountsCard
            homeReady={homeReady && !customizing}
            goal={empty ? (firstGoal ?? "exploring") : undefined}
            hideOptions={
              hasPortfolio || Boolean(starting && (hasBudget || firstPlan))
            }
          />
        )}
        {hydrated && !catchingUp && !noBalances && !(noAccounts && hasPortfolio) ? (
          <HomeActivation
            spending={!!preferences.data?.previewFeatures}
            returning={!!returning?.offeredAt}
            onboardingGoals={preferences.data?.onboardingGoals}
            member={member}
            latestVisible={latestVisible}
            weekly={returning?.weekly && latestVisible && member === null && !noAccounts && preferences.isSuccess ? {
              visit: returning.visit,
              weekly: returning.weekly,
              customizing,
              preferencesBusy: preferences.isFetching || worthQuery.isFetching || !worthQuery.isSuccess,
              stores: !!stores,
              insightsVisible: layout.some(entry => entry.id === "insights" && !entry.hidden),
              portfolioVisible: layout.some(entry => entry.id === "balance-sheet" && !entry.hidden) && !!worth?.netWorth.suggestPortfolioLink,
            } : undefined}
          />
        ) : null}
      </div>

      {noBalances
        ? hasBudget &&
          layout.some(
            (entry) => entry.id === "this-month" && !entry.hidden,
          ) && <ThisMonthSection />
        : homeRows(
            layout
              .filter((entry) => entry.id !== "net-worth" && !entry.hidden)
              .map((entry) => entry.id as HomeSectionId),
          ).map((row) => {
            const [first, second] = row;
            if (second === undefined)
              return <Fragment key={first}>{sections[first]}</Fragment>;
            if (first === "latest-transactions")
              return (
                <LatestTransactionsSection
                  key={first}
                  hideEmpty={noAccounts}
                  member={member}
                  aside={sections["this-month"]}
                />
              );
            return (
              <SectionRow key={first}>
                {sections[first]}
                {sections[second]}
              </SectionRow>
            );
          })}

      {hydrated && !catchingUp && !noBalances && stores ? (
        <MobileCompanionCard stores={stores} />
      ) : null}
      <CustomizeHomeSheet open={customizing} onOpenChange={setCustomizing} />
      {hydrated && !noBalances ? (
        <footer>
          <AccountsFreshness accounts={accountsData?.accounts} />
        </footer>
      ) : null}
    </div>
  );
}
