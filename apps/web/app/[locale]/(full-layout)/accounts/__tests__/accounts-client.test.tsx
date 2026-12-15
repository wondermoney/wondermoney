// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../messages/en/common.json";
import AccountsClient from "../accounts-client";

/*
 * The accounts page reaches the statement import from its toolbar, as mobile's overflow menu
 * does, and an account added by hand opens on its own page.
 */

type Account = {
  accountKey: number;
  myAccess: "owner" | "read";
  appuserCurrencyBalance?: number | null;
};

type BalanceChart = {
  data?: {
    currencyCode: string;
    points: { date: string; balance: number; dailyAmount: number }[];
    completeness: {
      currencyCode: string;
      isComplete: boolean;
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
  importOpen: false,
  importAccounts: null as null | Account[],
  offlineSuccess: null as
    null | ((account: { accountKey: number } | null) => Promise<void>),
  push: vi.fn(),
  replace: vi.fn(),
  balanceChart: null as null | BalanceChart,
  // The props each code-split chart was drawn with.
  chartProps: [] as Record<string, unknown>[],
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
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: h.replace }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("@/lib/utils/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("@/lib/account/useBankConnectionResult", () => ({
  useBankConnectionResult: () => null,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: h.accounts },
    isLoading: false,
    isFetching: false,
    isError: false,
  }),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: () => ({
    data: { transactions: [] },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useBalanceSeries", () => ({
  default: () => h.balanceChart ?? { data: undefined, isLoading: false },
}));
vi.mock("@/lib/api/account/useAccountsCashflow", () => ({
  default: () => ({
    data: { cashflow: [] },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useAccountsMetrics", () => ({
  default: () => ({
    data: { metrics: [] },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] }, isLoading: false }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => true,
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  // The dialog opens from its trigger, as the real one's DialogTrigger does.
  default: ({
    isOpen,
    setOpen,
    trigger,
    accounts,
  }: {
    isOpen: boolean;
    setOpen: (open: boolean) => void;
    trigger?: ReactNode;
    accounts: Account[];
  }) => {
    h.importOpen = isOpen;
    h.importAccounts = accounts;
    return <span onClick={() => setOpen(true)}>{trigger}</span>;
  },
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: ({ trigger }: { trigger?: ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: ({
    onSuccess,
  }: {
    onSuccess: (account: { accountKey: number } | null) => Promise<void>;
  }) => {
    h.offlineSuccess = onSuccess;
    return null;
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
vi.mock("@/components/account/MetricsCards", () => ({ default: () => null }));
vi.mock("@/components/dashboard/TimeframeSelect", () => ({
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
  h.accounts = [];
  h.importOpen = false;
  h.importAccounts = null;
  h.offlineSuccess = null;
  h.balanceChart = null;
  h.chartProps = [];
  h.push.mockClear();
  h.replace.mockClear();
});

function renderPage() {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <AccountsClient
        serverRenderedAt={0}
        initialAccountsData={{ accounts: h.accounts } as never}
        initialConfigsData={{} as never}
      />
    </NextIntlClientProvider>,
  );
}

test("the toolbar reaches the statement import, for the accounts the person may write to", async () => {
  h.accounts = [
    { accountKey: 1, myAccess: "owner" },
    { accountKey: 2, myAccess: "read" },
  ];
  renderPage();

  await userEvent.click(
    screen.getByRole("button", { name: "Import transactions" }),
  );
  assert.equal(h.importOpen, true);
  assert.deepEqual(
    h.importAccounts?.map((account) => account.accountKey),
    [1],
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

  // Only the cash flow's empty chart says it fills in with transactions; the balance chart does not.
  assert.equal(screen.queryAllByText(commonMessages["empty-chart-description"]).length, 1);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  assert.equal(refetch.mock.calls.length, 1);
});
