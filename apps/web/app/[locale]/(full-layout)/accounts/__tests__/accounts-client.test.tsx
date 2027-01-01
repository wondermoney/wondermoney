// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../messages/en/common.json";
import navigationMessages from "../../../../../messages/en/navigation.json";
import AccountsClient from "../accounts-client";

/*
 * The accounts page reaches the statement import from its toolbar, as mobile's overflow menu
 * does, and an account added by hand opens on its own page.
 */

type Account = {
  accountKey: number;
  myAccess: "owner" | "read";
  appuserCurrencyBalance?: number | null;
  accountOwnerAppuserKey?: { currencyKey: { code: string } };
};

type AccountsSummary = {
  currencyCode?: string;
  totalBalance?: number | null;
  completeness?: {
    currencyCode: string;
    isComplete: boolean;
    unconvertedAccounts: number;
    unconvertedCurrencies: string[];
  };
};

type BalanceChart = {
  data?: {
    currencyCode: string;
    points: { date: string; balance: number; dailyAmount: number }[];
    completeness: {
      currencyCode: string;
      isComplete: boolean;
      partialDays?: boolean;
      unconvertedAccounts: number;
      unconvertedCurrencies: string[];
    };
  };
  isLoading: boolean;
  isError?: boolean;
  error?: unknown;
  refetch?: () => Promise<unknown>;
};

const h = vi.hoisted(() => ({
  accounts: [] as Account[],
  role: "member" as "member" | "viewer" | "legacy" | "loading",
  search: "",
  bankError: false,
  fileStorage: true,
  accountsSummary: {} as AccountsSummary,
  transactions: [] as { transactionKey: number }[],
  importOpen: false,
  addOpen: false,
  importAccounts: null as null | Account[],
  offlineSuccess: null as
    null | ((account: { accountKey: number } | null) => Promise<void>),
  push: vi.fn(),
  replace: vi.fn(),
  balanceChart: null as null | BalanceChart,
  // The props each code-split chart was drawn with.
  chartProps: [] as Record<string, unknown>[],
  metricsRange: vi.fn(),
  cashflow: { cashflow: [] } as Record<string, unknown>,
  metrics: { metrics: [] } as Record<string, unknown>,
}));

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({}),
}));
vi.mock("next/dynamic", () => ({
  default: () => (props: Record<string, unknown>) => {
    h.chartProps.push(props);
    return null;
  },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: h.replace }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("@/lib/utils/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("@/lib/account/useBankConnectionResult", () => ({
  useBankConnectionResult: () => (h.bankError ? "error" : null),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    errorUpdateCount: 0,
    isSuccess: h.role !== "loading",
    data:
      h.role === "loading"
        ? undefined
        : {
            viewerAppuserKey: h.role === "legacy" ? null : 1,
            members: [
              { appuserKey: 1, role: h.role === "legacy" ? "member" : h.role },
            ],
          },
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: h.accounts, ...h.accountsSummary },
    isLoading: false,
    isFetching: false,
    isError: false,
  }),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: () => ({
    data: { transactions: h.transactions },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useBalanceSeries", () => ({
  default: () => h.balanceChart ?? { data: undefined, isLoading: false },
}));
vi.mock("@/lib/api/account/useAccountsCashflow", () => ({
  default: () => ({
    data: h.cashflow,
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useAccountsMetrics", () => ({
  default: (range: { fromDate?: Date; toDate?: Date }) => {
    h.metricsRange(range);
    return { data: h.metrics, isLoading: false, isPlaceholderData: false };
  },
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] }, isLoading: false }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.fileStorage,
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useConfirmedFeature: (
    select: (features: { fileStorage: boolean }) => boolean,
  ) => select({ fileStorage: h.fileStorage }),
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: ({ isOpen, accounts }: { isOpen: boolean; accounts: Account[] }) => {
    h.importOpen = isOpen;
    h.importAccounts = accounts;
    return null;
  },
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => {
    h.addOpen = isOpen;
    return null;
  },
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: ({ trigger }: { trigger?: ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="link-bank" /> : null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: ({
    isOpen,
    onSuccess,
  }: {
    isOpen: boolean;
    onSuccess: (account: { accountKey: number } | null) => Promise<void>;
  }) => {
    h.offlineSuccess = onSuccess;
    return isOpen ? <div data-testid="manual-account" /> : null;
  },
}));
vi.mock("@/components/account/AccountsEmptyStateV2", () => ({
  default: () => <div data-testid="empty" />,
}));
vi.mock("@/components/account/AccountsCategorySpending", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountsList", () => ({ default: () => null }));
vi.mock("@/components/account/TransactionsList", () => ({
  default: () => null,
}));
vi.mock("@/components/onboarding/AccountsOnboarding", () => ({
  AccountsOnboarding: () => null,
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/ui/DataProvenance", () => ({
  DataProvenance: () => null,
}));

afterEach(() => {
  cleanup();
  h.role = "member";
  h.search = "";
  h.bankError = false;
  h.fileStorage = true;
  h.accounts = [];
  h.transactions = [];
  h.accountsSummary = {};
  h.importOpen = false;
  h.addOpen = false;
  h.importAccounts = null;
  h.offlineSuccess = null;
  h.balanceChart = null;
  h.chartProps = [];
  h.cashflow = { cashflow: [] };
  h.metrics = { metrics: [] };
  h.push.mockClear();
  h.replace.mockClear();
  h.metricsRange.mockClear();
});

test("All Time asks for metrics through today with no lower date bound", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  renderPage();

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(
    screen.getByRole("menuitemradio", { name: "All Time" }),
  );
  const [range] = h.metricsRange.mock.lastCall ?? [];
  assert.equal(range.fromDate, undefined);
  assert.ok(range.toDate instanceof Date);
});

function page() {
  return (
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...navigationMessages }}
    >
      <AccountsClient
        serverRenderedAt={0}
        initialAccountsData={
          { accounts: h.accounts, ...h.accountsSummary } as never
        }
        initialConfigsData={{} as never}
      />
    </NextIntlClientProvider>
  );
}

function renderPage() {
  return render(page());
}

test("without storage the toolbar and bank recovery keep the manual paths only", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.bankError = true;
  h.fileStorage = false;
  renderPage();
  assert.ok(screen.getByText(commonMessages["bank-recovery-add-manually"]));
  assert.ok(
    !screen.queryByText(commonMessages["bank-recovery-import-statement"]),
  );
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  assert.ok(screen.getByRole("menuitem", { name: "Add transaction" }));
  assert.ok(!screen.queryByRole("menuitem", { name: "Import transactions" }));
  assert.equal(screen.getAllByRole("menuitemradio").length, 6);
});

test("the toolbar reaches the statement import, for the accounts the person may write to", async () => {
  h.accounts = [
    { accountKey: 1, myAccess: "owner" },
    { accountKey: 2, myAccess: "read" },
  ];
  renderPage();

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: "Import transactions" }),
  );
  await waitFor(() => assert.equal(h.importOpen, true));
  assert.deepEqual(
    h.importAccounts?.map((account) => account.accountKey),
    [1],
  );
});

test("Add account stays beside the heading and adding a transaction is in Actions", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  renderPage();

  const add = screen.getByRole("button", { name: "Add account" });
  assert.ok(
    add
      .closest("header")
      ?.contains(screen.getByRole("heading", { name: "Accounts" })),
  );
  const user = userEvent.setup();
  screen.getByRole("button", { name: "Actions" }).focus();
  await user.keyboard("{Enter}");
  const item = await screen.findByRole("menuitem", { name: "Add transaction" });
  item.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => assert.equal(h.addOpen, true));
  assert.equal(screen.queryByRole("menu"), null);
});

test("the household role controls account creation independently of access to an existing account", async () => {
  h.accounts = [{ accountKey: 2, myAccess: "read" }];
  const { rerender } = renderPage();
  const addAccount = () =>
    screen.queryByRole("button", { name: "Add account" });
  assert.ok(addAccount());

  h.role = "loading";
  rerender(page());
  assert.ok(!addAccount());
  h.role = "viewer";
  // The account list can still contain the last household’s writable data.
  h.accounts = [{ accountKey: 2, myAccess: "owner" }];
  rerender(page());
  assert.ok(!addAccount());
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  assert.equal(screen.queryByRole("menuitem"), null);
  assert.equal(screen.getAllByRole("menuitemradio").length, 6);
  await userEvent.keyboard("{Escape}");

  h.role = "member";
  rerender(page());
  assert.ok(addAccount());
});

test.each(["member", "legacy"] as const)(
  "a first-run link waits for the household before opening for a %s response",
  (role) => {
    h.accounts = [{ accountKey: 2, myAccess: "owner" }];
    h.role = "loading";
    h.search = "add=true&firstRun=manual";
    const { rerender } = renderPage();
    assert.ok(!screen.queryByTestId("manual-account"));
    assert.ok(!screen.queryByRole("button", { name: "Add account" }));
    h.role = role;
    rerender(page());
    screen.getByTestId("manual-account");
    screen.getByRole("button", { name: "Add account" });
  },
);

test.each(["manual", "sync"])(
  "a viewer cannot open %s creation from a link or bank recovery",
  (mode) => {
    h.accounts = [{ accountKey: 2, myAccess: "read" }];
    h.role = "viewer";
    h.bankError = true;
    h.search = `add=true&firstRun=${mode}`;
    renderPage();
    assert.ok(!screen.queryByTestId("manual-account"));
    assert.ok(!screen.queryByTestId("link-bank"));
    assert.ok(
      !screen.queryByText(commonMessages["bank-recovery-add-manually"]),
    );
    assert.ok(!screen.queryByText(commonMessages["bank-recovery-retry"]));
    assert.ok(
      !screen.queryByText(commonMessages["bank-recovery-import-statement"]),
    );
  },
);

test("view-only accounts keep the time period picker without transaction actions", async () => {
  h.accounts = [{ accountKey: 2, myAccess: "read" }];
  renderPage();
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  assert.equal(screen.queryByRole("menuitem"), null);
  assert.equal(screen.getAllByRole("menuitemradio").length, 6);
  assert.equal(
    screen.getByRole("menuitemradio", { checked: true }).textContent,
    commonMessages["timeframe-ytd"],
  );
});

test("with no transactions yet, the latest transactions offer a statement to import", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  renderPage();

  await userEvent.click(
    screen.getByRole("button", { name: "Import a statement" }),
  );
  assert.equal(h.importOpen, true);
});

test("an account added by hand opens on its own page", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  renderPage();

  await act(() => h.offlineSuccess!({ accountKey: 5 }));
  assert.deepEqual(h.push.mock.calls, [["/accounts/5"]]);
});

// The Balance growth chart draws the API's daily series (issue #1429), in one request.
const balanceChartProps = () =>
  h.chartProps.filter((props) => "points" in props).at(-1);

const series = (
  completeness: Partial<NonNullable<BalanceChart["data"]>["completeness"]> = {},
): BalanceChart => ({
  data: {
    currencyCode: "EUR",
    points: [
      { date: "2026-12-13", balance: 11_200, dailyAmount: 0 },
      { date: "2026-12-14", balance: 11_149, dailyAmount: 51 },
    ],
    completeness: {
      currencyCode: "EUR",
      isComplete: true,
      unconvertedAccounts: 0,
      unconvertedCurrencies: [],
      ...completeness,
    },
  },
  isLoading: false,
});

test("the balance chart draws the API's series in its currency", () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.balanceChart = series();
  renderPage();

  const props = balanceChartProps();
  assert.ok(props, "the chart is drawn");
  assert.equal(props.currencyCode, "EUR");
  assert.deepEqual(
    (props.points as { balance: number }[]).map((point) => point.balance),
    [11_200, 11_149],
  );
  assert.equal(screen.queryByRole("note"), null);
});

test("an opening balance alone leaves room for the first transaction", () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.transactions = [{ transactionKey: -1 }];
  h.balanceChart = series();
  h.balanceChart.data!.points = [];
  renderPage();

  assert.equal(
    screen.queryByText(commonMessages["empty-chart-description"]),
    null,
  );
  assert.equal(
    screen.queryByRole("region", { name: commonMessages["balance-growth"] }),
    null,
  );
  assert.equal(
    screen.queryByRole("heading", {
      name: commonMessages["accounts-overview-lead"]["left-over"],
    }),
    null,
  );
  screen.getByRole("button", { name: "Import a statement" });
});

test("an empty balance chart still explains an unavailable exchange rate", () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.balanceChart = series({
    isComplete: false,
    unconvertedAccounts: 1,
    unconvertedCurrencies: ["USD"],
  });
  h.balanceChart.data!.points = [];
  renderPage();
  assert.match(
    screen.getByRole("note").textContent ?? "",
    /USD is left out of this chart/,
  );
});

test("the balance chart waits for its series", () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.balanceChart = { isLoading: true };
  renderPage();

  assert.equal(balanceChartProps(), undefined);
});

test("the balance chart says which accounts it left out for want of an exchange rate", () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  h.balanceChart = series({
    isComplete: false,
    unconvertedAccounts: 1,
    unconvertedCurrencies: ["USD"],
  });
  renderPage();

  assert.match(
    screen.getByRole("note").textContent ?? "",
    /1 account in USD is left out of this chart/,
  );
});

test("a failed balance series says so and offers to try again, rather than an empty chart", async () => {
  h.accounts = [{ accountKey: 1, myAccess: "owner" }];
  const refetch = vi.fn(async () => undefined);
  h.balanceChart = {
    isLoading: false,
    isError: true,
    error: new Error("server error"),
    refetch,
  };
  renderPage();

  assert.equal(
    screen.queryByText(commonMessages["empty-chart-description"]),
    null,
  );
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  assert.equal(refetch.mock.calls.length, 1);
});

test("for a member in a different currency from the owner, the header shows the viewer-currency total matching the chart's today point", () => {
  // Owner's account is in EUR (1000 EUR), member's is in USD (500 USD); API converts total to USD (1750 USD).
  h.accounts = [
    {
      accountKey: 1,
      myAccess: "read",
      appuserCurrencyBalance: 1000,
      accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
    },
    {
      accountKey: 2,
      myAccess: "owner",
      appuserCurrencyBalance: 500,
      accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
    },
  ];
  h.accountsSummary = {
    currencyCode: "USD",
    totalBalance: 1750,
    completeness: {
      currencyCode: "USD",
      isComplete: true,
      unconvertedAccounts: 0,
      unconvertedCurrencies: [],
    },
  };
  h.balanceChart = {
    data: {
      currencyCode: "USD",
      points: [
        { date: "2026-12-13", balance: 1750, dailyAmount: 0 },
        { date: "2026-12-14", balance: 1750, dailyAmount: 0 },
      ],
      completeness: {
        currencyCode: "USD",
        isComplete: true,
        partialDays: false,
        unconvertedAccounts: 0,
        unconvertedCurrencies: [],
      },
    },
    isLoading: false,
  };
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /\$1,750\.00/);
  assert.doesNotMatch(container.textContent ?? "", /€/);
  assert.equal(balanceChartProps()?.currencyCode, "USD");
  assert.equal(screen.queryByRole("note"), null);
});

test("a missing historical rate keeps the header complete and notes the affected days under the chart", () => {
  h.accounts = [
    {
      accountKey: 1,
      myAccess: "owner",
      appuserCurrencyBalance: 1000,
      accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
    },
  ];
  h.accountsSummary = {
    currencyCode: "EUR",
    totalBalance: 1400,
    completeness: {
      currencyCode: "EUR",
      isComplete: true,
      unconvertedAccounts: 0,
      unconvertedCurrencies: [],
    },
  };
  h.balanceChart = series({
    isComplete: false,
    partialDays: true,
    unconvertedAccounts: 1,
    unconvertedCurrencies: ["USD"],
  });
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /€1,400\.00/);
  const notes = screen.getAllByRole("note");
  assert.equal(notes.length, 1);
  assert.match(
    notes[0].textContent ?? "",
    /1 account in USD is left out of this chart on days without an exchange rate/,
  );
});

test("an unconverted account today shows the partial header total with a notice matching the chart", () => {
  h.accounts = [
    {
      accountKey: 1,
      myAccess: "owner",
      appuserCurrencyBalance: 1000,
      accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
    },
    {
      accountKey: 2,
      myAccess: "owner",
      appuserCurrencyBalance: null,
      accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
    },
  ];
  h.accountsSummary = {
    currencyCode: "EUR",
    totalBalance: 1000,
    completeness: {
      currencyCode: "EUR",
      isComplete: false,
      unconvertedAccounts: 1,
      unconvertedCurrencies: ["JPY"],
    },
  };
  h.balanceChart = series({
    isComplete: false,
    partialDays: false,
    unconvertedAccounts: 1,
    unconvertedCurrencies: ["JPY"],
  });
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /€1,000\.00/);
  const notes = screen
    .getAllByRole("note")
    .map((node) => node.textContent ?? "");
  assert.equal(notes.length, 2);
  assert.match(notes[0], /1 account in JPY is left out of this total/);
  assert.match(notes[1], /1 account in JPY is left out of this chart/);
});

/*
 * Each figure is labelled with the currency its own response names (#1537): a viewer whose
 * currency differs from the first account's owner never sees that owner's currency on a figure.
 */
const partnerFirst: Account[] = [
  {
    accountKey: 1,
    myAccess: "read",
    appuserCurrencyBalance: 1000,
    accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
  },
  {
    accountKey: 2,
    myAccess: "owner",
    appuserCurrencyBalance: 500,
    accountOwnerAppuserKey: { currencyKey: { code: "USD" } },
  },
];

const metric = (inflow: number, outflow: number) => ({
  accountKey: 2,
  accountName: "Checking",
  currencyCode: "USD",
  type: "inflow",
  inflowCurrentPeriod: inflow,
  inflowPastPeriod: 0,
  inflowDelta: inflow,
  inflowDeltaPercentage: 0,
  outflowCurrentPeriod: outflow,
  outflowPastPeriod: 0,
  outflowDelta: outflow,
  outflowDeltaPercentage: 0,
  transactionCountCurrentPeriod: 1,
  transactionCountPastPeriod: 0,
  transactionCountDelta: 1,
  transactionCountDeltaPercentage: 0,
});

test("a total whose response names no currency is a plain figure, not in the first account's currency", () => {
  h.accounts = partnerFirst;
  h.accountsSummary = { totalBalance: 1750 };
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /1,750\.00/);
  assert.doesNotMatch(container.textContent ?? "", /€/);
});

test("the months are in the currency the cash-flow response names", () => {
  h.accounts = partnerFirst;
  h.cashflow = {
    cashflow: [
      {
        amount: 120,
        date: "2026-11-01T00:00:00.000Z",
        expenses: 80,
        income: 200,
        savingsRate: 0.6,
      },
    ],
    completeness: {
      currencyCode: "USD",
      isComplete: true,
      unconvertedTransactions: 0,
    },
  };
  renderPage();

  const months = screen.getByRole("list", { name: "What was left" });
  assert.match(months.textContent ?? "", /\$120/);
  assert.match(months.textContent ?? "", /Nov/);
});

test("the flows and the change beside the total are in the metrics response's currency", () => {
  h.accounts = partnerFirst;
  h.accountsSummary = { currencyCode: "USD", totalBalance: 1750 };
  h.metrics = { currencyCode: "USD", metrics: [metric(300, 100)] };
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /Inflow\$300\.00/);
  assert.match(container.textContent ?? "", /Outflow\$100\.00/);
  assert.match(container.textContent ?? "", /Saved\$200\.00/);
  // The change over the period (+200) sits under the total, named for its period.
  assert.match(container.textContent ?? "", /\+\$200\.00this year/);
  assert.doesNotMatch(container.textContent ?? "", /€/);
});

test("flows from a metrics response that names no currency are plain figures", () => {
  h.accounts = partnerFirst;
  h.metrics = { metrics: [metric(300, 100)] };
  const { container } = renderPage();

  assert.match(container.textContent ?? "", /Inflow300\.00/);
  assert.doesNotMatch(container.textContent ?? "", /[€$]/);
});
