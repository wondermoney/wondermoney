"use client";

import {
  type DashboardSectionId,
  mergeDashboardLayout,
} from "@wondermoney/shared/dashboard-layout";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, type ReactNode, useState } from "react";

import AccountsFreshness from "@/components/account/AccountsFreshness";
import { BankKeyWaitingCard } from "@/components/activation/BankKeyWaitingCard";
import {
  NoAccountsCard,
  useNoAccountsCardShown,
} from "@/components/activation/NoAccountsCard";
import { SetupChecklistCard } from "@/components/activation/SetupChecklistCard";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { Button } from "@/components/ui/button";
import { SectionRow } from "@/components/ui/RuledSection";
import useAccounts from "@/lib/api/account/useAccounts";
import useBudgetsFull from "@/lib/api/budget/useBudgetsFull";
import useGoals from "@/lib/api/goals/useGoals";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { useReturnVisit } from "@/lib/home/ReturnVisitProvider";
import type { MemberFilter } from "@/lib/household/member-attribution";
import { useIsHouseholdViewer } from "@/lib/household/useIsHouseholdViewer";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import type { MobileStoreLinks } from "@/lib/mobile-app/store-links";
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

/**
 * The ways in for a household with no accounts, then the activation checklist. While the card
 * offers them, the checklist leaves its own account row out, so the empty Home asks once.
 */
function HomeActivation({
  member,
  latestVisible,
  onboardingGoals,
}: {
  onboardingGoals?: readonly string[];
  member: MemberFilter;
  latestVisible: boolean;
}) {
  const noAccountsCard = useNoAccountsCardShown();
  const readOnly = useIsHouseholdViewer();
  const { data: accountsData, isSuccess: accountsLoaded } = useAccounts();
  const { data: portfoliosData } = usePortfolios();
  const { data: budgetsData } = useBudgetsFull();
  const hasTransactions = useChecklistTransactions(member, latestVisible);

  const { data: goals } = useGoals(
    { includeArchived: true },
    { enabled: !readOnly && hasTransactions && !!onboardingGoals?.includes("financial_freedom") },
  );
  const accountCount = accountsData?.accounts?.length ?? 0;
  const portfolioCount = portfoliosData?.portfolios?.length ?? 0;

  return (
    <>
      <NoAccountsCard />
      {accountsLoaded && !readOnly ? (
        <SetupChecklistCard
          hasAccount={accountCount > 0}
          hideAccountStep={noAccountsCard}
          hasTransactions={hasTransactions}
          onboardingGoals={onboardingGoals}
          hasCard={accountsData?.accounts.some((a) => !!a.creditCard && !a.closed)}
          hasGoal={goals && goals.goals.length > 0}
          hasBudget={budgetsData && budgetsData.budgets.length > 0}
          hasPortfolio={portfoliosData && portfolioCount > 0}
        />
      ) : null}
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
  const [customizing, setCustomizing] = useState(false);
  const layout = mergeDashboardLayout(preferences.data?.dashboardLayout);
  // One member's (or Shared) home, from the URL's `member`. The budget month and loans stay the
  // household's: their figures come from endpoints that do not take the filter. The credit cards
  // narrow to the cards the member holds a part of, as the balance sheet counts them.
  const { filter: member } = useMemberFilter();
  // The no-accounts card offers the ways in, so the net worth's own "Add an account" steps aside.
  const noAccounts = useNoAccountsCardShown();

  const latestVisible = layout.some(entry => entry.id === "latest-transactions" && !entry.hidden);
  const sections: Record<HomeSectionId, ReactNode> = {
    insights: <InsightsSection />,
    "this-month": <ThisMonthSection />,
    "credit-cards": <CreditCardsSection member={member} />,
    "balance-sheet": <BalanceSheetSection member={member} />,
    cashflow: <CashflowSection member={member} hideEmpty={noAccounts} />,
    loans: <LoansSection />,
    "latest-transactions": <LatestTransactionsSection member={member} hideEmpty={noAccounts} />,
  };

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      {hydrated ? <BankAlertsBanner /> : null}
      {hydrated ? <ImportResumeBanner /> : null}
      {hydrated ? <BankKeyWaitingCard /> : null}
      {hydrated ? <ExistingAccountOffers /> : null}
      {hydrated ? <LegacyBankMigrationBanner /> : null}

      <div className="flex flex-col gap-2">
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
                <SlidersHorizontal className="icon-action" aria-hidden="true" />
              </Button>
            </>
          }
        />
        {hydrated && returning?.offeredAt && !preferences.isPending ? (
          <ReturnReview visit={returning.visit} hidden={!latestVisible || preferences.isError || member !== null || noAccounts} />
        ) : null}
        {hydrated ? (
          <HomeActivation
            onboardingGoals={preferences.data?.onboardingGoals}
            member={member}
            latestVisible={latestVisible}
          />
        ) : null}
      </div>

      {homeRows(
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

      {hydrated && stores ? <MobileCompanionCard stores={stores} /> : null}
      <CustomizeHomeSheet open={customizing} onOpenChange={setCustomizing} />
      {hydrated ? (
        <footer>
          <AccountsFreshness accounts={accountsData?.accounts} />
        </footer>
      ) : null}
    </div>
  );
}
