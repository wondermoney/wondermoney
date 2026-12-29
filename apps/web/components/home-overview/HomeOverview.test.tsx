// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { dashboardLayoutForGoals } from "@wondermoney/shared/dashboard-layout";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enMessages from "../../messages/en/home.json";
import { HomeOverview } from "./HomeOverview";

const state = vi.hoisted(() => ({
  preferences: {} as Record<string, unknown>,
  noAccounts: true,
  readOnly: false,
  heroHidesEmptyAction: undefined as boolean | undefined,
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
vi.mock("@/lib/household/useIsHouseholdViewer", () => ({
  useIsHouseholdViewer: () => state.readOnly,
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
vi.mock("./ImportResumeBanner", () => ({ ImportResumeBanner: () => null }));
vi.mock("./BankAlertsBanner", () => ({ BankAlertsBanner: () => null }));
vi.mock("@/components/activation/BankKeyWaitingCard", () => ({ BankKeyWaitingCard: () => null }));
vi.mock("@/components/banking/ExistingAccountOffers", () => ({ default: () => null }));
vi.mock("./LegacyBankMigrationBanner", () => ({ LegacyBankMigrationBanner: () => null }));
vi.mock("./CustomizeHomeSheet", () => ({ CustomizeHomeSheet: () => null }));
vi.mock("@/components/activation/SetupChecklistCard", () => ({
  SetupChecklistCard: ({
    hideAccountStep,
    hasTransactions,
  }: {
    hideAccountStep?: boolean;
    hasTransactions: boolean;
  }) => {
    state.checklistHidesAccount = hideAccountStep;
    state.checklistHasTransactions = hasTransactions;
    return null;
  },
}));
vi.mock("@/components/activation/NoAccountsCard", () => ({
  NoAccountsCard: () => <div data-testid="no-accounts-card" />,
  useNoAccountsCardShown: () => state.noAccounts,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isSuccess: true }),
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
  default: () => ({ data: { goals: [] } }),
}));
vi.mock("@/lib/api/budget/useBudgetsFull", () => ({
  default: () => ({ data: { budgets: [] } }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({
  default: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: () => ({ data: { portfolios: [] }, isSuccess: true }),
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
    data: { previewFeatures: false, dashboardLayout },
  };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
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
