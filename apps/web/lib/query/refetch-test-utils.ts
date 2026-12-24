import {
  QueryClient,
  type QueryKey,
  QueryObserver,
} from "@tanstack/react-query";

import { installmentPlanKeys } from "@/lib/api/installment-plans/keys";
import { loanKeys } from "@/lib/api/loan/keys";
import { reportsKeys } from "@/lib/api/reports/keys";

/**
 * Test support for cache invalidation: mounts one observed query per key (as a
 * screen showing it would), runs `action`, and counts how many times each
 * query was fetched again. 0 means the screen stays stale; 2 or more means a
 * second invalidation cancelled the first refetch and started another.
 */
export async function refetchesAfter(
  keys: readonly QueryKey[],
  action: (client: QueryClient) => unknown,
  client: QueryClient = new QueryClient({
    defaultOptions: {
      queries: { gcTime: Infinity, retry: false, staleTime: Infinity },
    },
  }),
): Promise<Map<string, number>> {
  const fetches = new Map<string, number>(
    keys.map((key) => [JSON.stringify(key), 0]),
  );
  const unsubscribes = keys.map((key) => {
    const name = JSON.stringify(key);
    client.setQueryData(key, 0);
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: async () => {
        fetches.set(name, (fetches.get(name) ?? 0) + 1);
        return 1;
      },
    });
    return observer.subscribe(() => undefined);
  });
  await action(client);
  // Helpers that do not return their promises still start every refetch
  // synchronously; let those settle before counting.
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const unsubscribe of unsubscribes) unsubscribe();
  return fetches;
}

/** The keys `fetches` saw refetched more than once. */
export const refetchedTwice = (fetches: Map<string, number>) =>
  [...fetches].filter(([, count]) => count > 1).map(([key]) => key);

/** The keys `fetches` never saw refetched. */
export const notRefetched = (fetches: Map<string, number>) =>
  [...fetches].filter(([, count]) => count === 0).map(([key]) => key);

/** One query per screen that shows money, keyed the way its hook keys it. */
export const SCREENS = {
  account: ["account", "7"],
  accounts: ["accounts"],
  transactions: ["transactions"],
  ledger: ["accounts-transactions", { page: 1 }],
  pagedLedger: ["accounts-transactions-infinite", { accountKeys: "7" }],
  accountLedger: ["account-transactions", "7"],
  reviewSummary: ["account-transaction-review-summary"],
  accountsMetrics: ["accounts-metrics"],
  accountMetrics: ["account-metrics", "7"],
  balanceSeries: ["account-balance-series", { accountId: 7 }],
  cashflow: ["accounts-cashflow", "2026-12"],
  categorySpending: ["transactions-category-spending", "2026-12"],
  netWorth: ["net-worth"],
  netWorthHistory: reportsKeys.netWorthHistory({}),
  spendingReport: reportsKeys.spendingByCategory({}),
  categories: ["categories"],
  configs: ["configs"],
  budgetsFull: ["budgets-full"],
  budget: ["budget", 3],
  budgetForecast: ["budget", 3, "forecast", 6],
  budgetMonth: ["budget-template-year-month", 3, 2026, 12],
  recurringItems: ["recurring-items"],
  recurringSummary: ["recurring-summary"],
  billsCalendar: ["recurring-occurrences", "2026-12-01", "2026-12-31"],
  accountForecast: ["account-forecast", "all", 30],
  // Keyed as the loan pages key them (`loanKeys`, with the numeric id).
  loans: loanKeys.all,
  loansOverview: loanKeys.overview(),
  loan: loanKeys.detail(5),
  loanRepayments: loanKeys.repayments(5),
  loanRepaymentCandidates: loanKeys.repaymentCandidates(5),
  portfolios: ["portfolios"],
  portfolio: ["portfolio", 3],
  portfolioDashboard: ["portfolio-dashboard", 3, "YTD"],
  portfolioPerformance: ["portfolio-performance", 3, "YTD"],
  portfolioHoldings: ["portfolio-holdings", "3"],
  portfolioTransactions: ["portfolio-transactions", { portfolioId: 3 }],
  portfolioHistoryStatus: ["portfolio-history-status", 3],
  // An open holding's totals (asset 8 in portfolio 3), as `useHoldingTotals` keys them.
  holdingTotals: ["holding-totals", 8, 3],
  tags: ["tags"],
  transactionHistory: ["transaction-history", 31],
  cardStatements: ["credit-card-statements", "7", "2026-11-01", "2026-12-01"],
  // The statement opened in the card's tab, with the rows it counts.
  cardStatementDetail: ["credit-card-statements", "7", "detail", "2026-11-25"],
  // Home's credit cards, the household's (`useCreditCardSummaries` with no member).
  cardSummaries: ["credit-card-summaries", null],
  installmentPlans: installmentPlanKeys.list(7),
} as const satisfies Record<string, QueryKey>;

export type Screen = keyof typeof SCREENS;

export const TRANSACTION_LIST_SCREENS: Screen[] = [
  "transactions",
  "ledger",
  "pagedLedger",
  "accountLedger",
];

/** What `invalidateTransactions` refreshes: the lists and the account figures. */
export const TRANSACTION_SCREENS: Screen[] = [
  ...TRANSACTION_LIST_SCREENS,
  "reviewSummary",
  "accountsMetrics",
  "accountMetrics",
  "balanceSeries",
  "cashflow",
  "categorySpending",
  "netWorth",
  "cardStatements",
  "cardStatementDetail",
  "cardSummaries",
];

/** What `invalidateSpendingTotals` refreshes: those, the reports and the budgets. */
export const SPENDING_SCREENS: Screen[] = [
  ...TRANSACTION_SCREENS,
  "netWorthHistory",
  "spendingReport",
  "budgetsFull",
  "budget",
  "budgetForecast",
  "budgetMonth",
];

/** The recurring series and their projections, but the budget forecast. */
export const RECURRING_SCREENS: Screen[] = [
  "recurringItems",
  "recurringSummary",
  "billsCalendar",
  "accountForecast",
];

/** What `invalidateAccounts` refreshes. */
export const ACCOUNT_SCREENS: Screen[] = [
  "account",
  "accounts",
  "categories",
  "installmentPlans",
  ...RECURRING_SCREENS,
  ...SPENDING_SCREENS,
];

/** The loans list and overview, and loan 5 with its repayments and candidates. */
export const LOAN_SCREENS: Screen[] = [
  "loans",
  "loansOverview",
  "loan",
  "loanRepayments",
  "loanRepaymentCandidates",
];

/** The portfolios list and portfolio 3's page, with a holding's totals. */
export const PORTFOLIO_SCREENS: Screen[] = [
  "portfolios",
  "portfolio",
  "portfolioDashboard",
  "portfolioPerformance",
  "portfolioHoldings",
  "portfolioTransactions",
  "portfolioHistoryStatus",
  "holdingTotals",
];

/**
 * Runs `action` with every screen in `SCREENS` on view and answers which of
 * them it refetched (in `SCREENS` order) and which it fetched more than once.
 */
export async function screensRefetchedBy(
  action: (client: QueryClient) => unknown,
): Promise<{ refetched: Screen[]; twice: Screen[] }> {
  const screens = Object.keys(SCREENS) as Screen[];
  const fetches = await refetchesAfter(
    screens.map((screen) => SCREENS[screen]),
    action,
  );
  const count = (screen: Screen) =>
    fetches.get(JSON.stringify(SCREENS[screen])) ?? 0;
  return {
    refetched: screens.filter((screen) => count(screen) > 0),
    twice: screens.filter((screen) => count(screen) > 1),
  };
}

/** `screens` in `SCREENS` order, to compare with `screensRefetchedBy`. */
export const inScreenOrder = (screens: Screen[]) => {
  const wanted = new Set(screens);
  return (Object.keys(SCREENS) as Screen[]).filter((screen) =>
    wanted.has(screen),
  );
};
