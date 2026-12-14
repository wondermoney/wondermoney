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
  transactions: unknown[];
  isLoading: boolean;
  complete: boolean;
  truncated: boolean;
  isError: boolean;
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
vi.mock("@/lib/api/account/useAccountBalanceChartTransactions", () => ({
  useAccountsBalanceChartTransactions: () =>
    h.balanceChart ?? {
      transactions: [],
      isLoading: false,
      complete: true,
      truncated: false,
      isError: false,
    },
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

// Issue #1398: the Balance growth chart summed only the accounts with rows among the first 100.
const balanceChartProps = () =>
  h.chartProps.filter((props) => "accounts" in props).at(-1);

test("the balance chart sums every account, one with no row in the period too", () => {
  h.accounts = [
    { accountKey: 1, myAccess: "owner", appuserCurrencyBalance: 1149 },
    { accountKey: 2, myAccess: "owner", appuserCurrencyBalance: 10_000 },
  ];
  // Every account was quiet over the period: still a line, at their balances.
  renderPage();

  const props = balanceChartProps();
  assert.ok(props, "the chart is drawn with no row in the period");
  assert.deepEqual(
    (props.accounts as Account[]).map((account) => account.accountKey),
    [1, 2],
  );
  assert.ok(props.fromDate instanceof Date);
});

test("the balance chart waits for every page, and starts at the oldest row loaded when paging stopped short", () => {
  h.accounts = [
    { accountKey: 1, myAccess: "owner", appuserCurrencyBalance: 5 },
  ];
  h.balanceChart = {
    transactions: [],
    isLoading: false,
    complete: false,
    truncated: false,
    isError: false,
  };
  renderPage();
  assert.equal(balanceChartProps(), undefined);
  cleanup();

  h.balanceChart = {
    transactions: [{ transactionKey: 1 }],
    isLoading: false,
    complete: true,
    truncated: true,
    isError: true,
  };
  renderPage();
  const props = balanceChartProps();
  assert.ok(props);
  assert.equal(props.fromDate, undefined);
});
