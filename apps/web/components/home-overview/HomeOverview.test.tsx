// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { dashboardLayoutForGoals } from "@wondermoney/shared/dashboard-layout";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import enMessages from "../../messages/en/home.json";
import { HomeOverview } from "./HomeOverview";

const state = vi.hoisted(() => ({
  preferences: {} as Record<string, unknown>,
  returning: false,
  noAccounts: true,
  emptySheet: false,
  hasPortfolio: false,
  hasPlan: false,
  firstGoal: undefined as string | undefined,
  preview: false,
  checklistHidden: false,
  spendingCard: true,
  recovery: "",
  readOnly: false,
  heroHidesEmptyAction: undefined as boolean | undefined,
  checklistHidesStart: undefined as boolean | undefined,
  checklistHidesAccount: undefined as boolean | undefined,
  checklistHasTransactions: undefined as boolean | undefined,
  fallbackReads: 0,
  pending: false,
  transactions: [] as { transactionKey: number }[],
}));

vi.mock("@/lib/api/user-preferences/useUserPreferences", () => ({
  default: () => state.preferences,
}));
vi.mock("@/lib/utils/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: state.readOnly,
    canWrite: !state.readOnly,
  }),
}));
vi.mock("@/lib/household/useMemberFilter", () => ({
  useMemberFilter: () => ({
    filter: null,
    memberKeys: undefined,
    setFilter: () => {},
  }),
}));
vi.mock("@/components/household/MemberFilterSelect", () => ({
  MemberFilterControl: () => null,
}));
vi.mock("@/lib/home/ReturnVisitProvider", async () => {
  const { useState } = await import("react");
  return {
    useReturnVisit() {
      const [dismissed, dismiss] = useState(false);
      return state.returning && !dismissed
        ? { offeredAt: 1, promoted: true, visit: { stop: () => dismiss(true) } }
        : null;
    },
  };
});
vi.mock("./ReturnReview", () => ({
  ReturnReview: ({ visit }: { visit: { stop: () => void } }) => <button onClick={visit.stop}>Not now</button>,
}));
vi.mock("./MobileCompanionCard", () => ({ MobileCompanionCard: () => <div>Companion</div> }));
vi.mock("./ImportResumeBanner", () => ({ ImportResumeBanner: () => null }));
vi.mock("./BankAlertsBanner", () => ({ BankAlertsBanner: () => null }));
vi.mock("@/components/activation/BankKeyWaitingCard", () => ({
  BankKeyWaitingCard: () => null,
  useBankKeyWaiting: () => ({ waiting: state.recovery === "key" }),
}));
vi.mock("@/lib/api/banking/useBankingAlerts", () => ({
  default: () => ({ data: { alerts: state.recovery === "bank" ? [{}] : [] } }),
}));
vi.mock("@/lib/api/transaction-import/useUnfinishedImport", () => ({
  useUnfinishedImport: () => ({ data: state.recovery === "import" ? {} : null }),
}));
vi.mock("@/lib/utils/useDismissibleActivation", () => ({
  useDismissibleActivation: () => ({ isDismissed: state.checklistHidden }),
}));
vi.mock("@/components/activation/WeeklySummary", () => ({
  WeeklySummary: ({ children }: { children: import("react").ReactNode }) => children,
}));
vi.mock("@/components/activation/FirstAnswer", async () => {
  const { useEffect } = await import("react");
  return {
    FirstAnswer: ({ onShown }: { onShown: (shown: boolean) => void }) => {
      useEffect(() => {
        if (!state.spendingCard) return;
        onShown(true);
        return () => onShown(false);
      }, [onShown]);
      return state.spendingCard ? <div data-testid="first-answer" /> : null;
    },
  };
});
vi.mock("@/components/banking/ExistingAccountOffers", () => ({ default: () => null }));
vi.mock("./LegacyBankMigrationBanner", () => ({ LegacyBankMigrationBanner: () => null }));
vi.mock("./CustomizeHomeSheet", () => ({ CustomizeHomeSheet: () => null }));
vi.mock("@/components/activation/SetupChecklistCard", () => ({
  SetupChecklistCard: ({
    hideAccountStep,
    hideStartSteps,
    hasTransactions,
  }: {
    hideAccountStep?: boolean;
    hideStartSteps?: boolean;
    hasTransactions: boolean;
  }) => {
    if (state.checklistHidden) return null;
    state.checklistHidesAccount = hideAccountStep;
    state.checklistHidesStart = hideStartSteps;
    state.checklistHasTransactions = hasTransactions;
    return <div>Checklist</div>;
  },
}));
vi.mock("@/components/activation/NoAccountsCard", () => ({
  NoAccountsCard: ({goal, hideOptions}: {goal?: string; hideOptions?:boolean}) =>
    hideOptions ? null : <div data-testid="no-accounts-card">{goal}</div>,
  useNoAccountsCardShown: () => state.noAccounts,
}));
vi.mock("@/components/goals/GoalCard", () => ({
  default: () => <div data-testid="goal-progress"/>,
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: state.noAccounts ? [] : [{}] }, isSuccess: true }),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: (params: { limit: number }, options?: { enabled?: boolean }) => {
    if (params.limit === 1 && options?.enabled !== false) state.fallbackReads++;
    return {
      isPending: state.pending,
      data: { transactions: state.transactions },
    };
  },
}));
vi.mock("@/lib/api/goals/useGoals", () => ({
  default: () => ({ data: { goals: state.hasPlan ? [{goalKey:1}] : [] } }),
}));
vi.mock("@/lib/api/budget/useBudgetsFull", () => ({
  default: () => ({ data: { budgets: [] } }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({
  default: () => ({ data: state.emptySheet ? {netWorth:{netWorth:0, rows:[]}} : undefined, isLoading: false, isError: false }),
}));
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: () => ({ data: { portfolios: state.hasPortfolio ? [{portfolioKey:1,balance:0}] : [] }, isSuccess: true }),
}));

vi.mock("./NetWorthHero", () => ({
  NetWorthHero: ({
    actions,
    hideEmptyAction,
  }: {
    actions?: import("react").ReactNode;
    hideEmptyAction?: boolean;
  }) => {
    state.heroHidesEmptyAction = hideEmptyAction;
    return <div data-testid="section-net-worth">net-worth{actions}</div>;
  },
}));
vi.mock("./InsightsSection", () => ({
  InsightsSection: () => <div data-testid="section-insights">insights</div>,
}));
vi.mock("./ThisMonthSection", () => ({
  ThisMonthSection: () => (
    <div data-testid="section-this-month">this-month</div>
  ),
}));
vi.mock("./CreditCardsSection", () => ({
  CreditCardsSection: () => (
    <div data-testid="section-credit-cards">credit-cards</div>
  ),
}));
vi.mock("./BalanceSheetSection", () => ({
  BalanceSheetSection: () => (
    <div data-testid="section-balance-sheet">balance-sheet</div>
  ),
}));
vi.mock("./CashflowSection", () => ({
  CashflowSection: () => <div data-testid="section-cashflow">cashflow</div>,
}));
vi.mock("./LoansSection", () => ({
  LoansSection: () => <div data-testid="section-loans">loans</div>,
}));
vi.mock("./LatestTransactionsSection", () => ({
  LatestTransactionsSection: ({
    aside,
  }: {
    aside?: import("react").ReactNode;
  }) => (
    <div data-testid="section-latest-transactions">
      latest-transactions{aside}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  state.noAccounts = true;
  state.returning = false;
  state.emptySheet = false;
  state.hasPortfolio = false;
  state.hasPlan = false;
  state.firstGoal = undefined;
  state.preview = false;
  state.checklistHidden = false;
  state.spendingCard = true;
  state.checklistHidesStart = undefined;
  state.recovery = "";
  state.readOnly = false;
  state.heroHidesEmptyAction = undefined;
  state.checklistHidesAccount = undefined;
  state.checklistHasTransactions = undefined;
  state.transactions = [];
  state.fallbackReads = 0;
  state.pending = false;
});

function renderHome(dashboardLayout?: { id: string; hidden: boolean }[]) {
  state.preferences = {
    isPending: false,
    isError: false,
    data: { previewFeatures: state.preview, dashboardLayout, onboardingGoals: state.firstGoal ? [state.firstGoal] : [] },
  };
  render(
    <NextIntlClientProvider locale="en" messages={{...enMessages,...commonMessages}}>
      <HomeOverview />
    </NextIntlClientProvider>,
  );
}

const renderedSections = () =>
  Array.from(document.querySelectorAll('[data-testid^="section-"]')).map(
    (element) => element.getAttribute("data-testid")?.replace("section-", ""),
  );

test("renders the default order when nothing is saved", () => {
  renderHome();

  assert.deepEqual(renderedSections(), [
    "net-worth",
    "insights",
    "latest-transactions",
    "this-month",
    "cashflow",
    "balance-sheet",
    "credit-cards",
    "loans",
  ]);
});

test("renders the saved order and skips hidden sections", () => {
  renderHome([
    { id: "net-worth", hidden: false },
    { id: "loans", hidden: false },
    { id: "this-month", hidden: true },
    { id: "latest-transactions", hidden: false },
    { id: "balance-sheet", hidden: true },
  ]);

  // The saved layout predates insights, the credit cards and cashflow, so they are appended, visible.
  assert.deepEqual(renderedSections(), [
    "net-worth",
    "loans",
    "latest-transactions",
    "insights",
    "cashflow",
    "credit-cards",
  ]);
});

test("leads with the cards, then this month, for the layout a credit card goal sets", () => {
  renderHome(dashboardLayoutForGoals(["credit_card"]));

  assert.deepEqual(renderedSections(), [
    "net-worth",
    "credit-cards",
    "this-month",
    "latest-transactions",
    "cashflow",
    "insights",
    "loans",
  ]);
});

test("a return leaves the dashboard in place and releases setup and companion on dismissal", () => {
  state.noAccounts = false;
  state.returning = true;
  state.preferences = { data: {} };
  render(
    <NextIntlClientProvider locale="en" messages={{ ...enMessages, ...commonMessages }}>
      <HomeOverview stores={{ appStore: "apple", googlePlay: "google" }} />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByTestId("section-latest-transactions"));
  assert.equal(screen.queryByText("Checklist"), null);
  assert.equal(screen.queryByText("Companion"), null);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  assert.ok(screen.getByText("Checklist"));
  assert.ok(screen.getByText("Companion"));
});

test("shows the customize affordance", () => {
  renderHome();

  assert.ok(screen.getByRole("button", { name: "Customize" }));
});

test("with no accounts, the no-accounts card offers the ways in and net worth drops its own button", () => {
  renderHome();

  assert.ok(screen.getByTestId("no-accounts-card"));
  assert.equal(state.heroHidesEmptyAction, true);
  // The card asks for the account; the checklist does not ask again.
  assert.equal(state.checklistHidesAccount, true);
});

test("with an account, net worth keeps its empty-state button", () => {
  state.noAccounts = false;
  renderHome();

  assert.equal(state.heroHidesEmptyAction, false);
  assert.equal(state.checklistHidesAccount, false);
});

test("after finish later the saved goal replaces empty reports and the checklist", () => {
  state.emptySheet = true;
  state.firstGoal = "budget";
  renderHome();
  assert.equal(screen.getByTestId("no-accounts-card").textContent, "budget");
  assert.deepEqual(renderedSections(), []);
  assert.equal(state.checklistHasTransactions, undefined);
});

test("a portfolio without investments offers its first transaction instead of bank setup", () => {
  state.emptySheet = true;
  state.hasPortfolio = true;
  renderHome();
  assert.equal(screen.queryByTestId("no-accounts-card"), null);
  assert.ok(screen.getByRole("button",{name:commonMessages["add-transaction"]}));
});

test("a saved goal without bank accounts shows progress instead of asking for a second goal", () => {
  state.emptySheet = true;
  state.hasPlan = true;
  renderHome();
  assert.equal(screen.queryByTestId("no-accounts-card"),null);
  assert.ok(screen.getByTestId("goal-progress"));
});

test("the checklist asks for transactions until a real one exists, not an opening balance", () => {
  state.noAccounts = false;
  // A manual account with nothing in it lists only its synthetic opening balance.
  state.transactions = [{ transactionKey: -3 }];
  renderHome();
  assert.equal(state.checklistHasTransactions, false);
  cleanup();

  state.transactions = [{ transactionKey: -3 }, { transactionKey: 57 }];
  renderHome();
  assert.equal(state.checklistHasTransactions, true);
});

test("the checklist waits for Latest and accepts a real row without a second list", () => {
  state.pending = true;
  renderHome();
  assert.equal(state.fallbackReads, 0);
  cleanup();

  state.pending = false;
  state.transactions = [{ transactionKey: 3 }];
  renderHome();
  assert.equal(state.checklistHasTransactions, true);
  assert.equal(state.fallbackReads, 0);
});

test("when Latest is hidden the checklist checks the household immediately", () => {
  state.pending = true;
  renderHome([{ id: "latest-transactions", hidden: true }]);
  assert.equal(state.fallbackReads, 1);
});

test("a household viewer is not offered setup actions that require write access", () => {
  state.readOnly = true;
  state.noAccounts = false;
  renderHome();
  assert.equal(state.checklistHasTransactions, undefined);
});

test.each(["", "bank", "key", "import"])("the spending preview yields to recovery (%s)", (recovery) => {
  state.noAccounts = false;
  state.firstGoal = "spending";
  state.preview = true;
  state.recovery = recovery;
  renderHome();
  assert.equal(!!screen.queryByTestId("first-answer"), !recovery);
  assert.ok(screen.getByText("Checklist"));
  assert.equal(state.checklistHidesStart, !recovery);
});

test.each([
  ["beside the spending card, without repeating its steps", true],
  ["after Done or with the Home switch off", false],
])("a preview member with another goal keeps the checklist %s", (_, card) => {
  state.noAccounts = false;
  state.firstGoal = "budget";
  state.preview = true;
  state.spendingCard = card;
  renderHome();
  assert.equal(!!screen.queryByTestId("first-answer"), card);
  assert.ok(screen.getByText("Checklist"));
  assert.equal(state.checklistHidesStart, card);
});

test("hiding the checklist still offers a first report without a spending goal", () => {
  state.noAccounts = false;
  state.firstGoal = "budget";
  state.preview = true;
  state.checklistHidden = true;
  renderHome();
  assert.ok(screen.queryByTestId("first-answer"));
  assert.equal(screen.queryByText("Checklist"), null);
});
