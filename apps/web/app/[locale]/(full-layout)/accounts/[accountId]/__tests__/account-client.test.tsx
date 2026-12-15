// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../../messages/en/common.json";
import AccountClient from "../account-client";

/*
 * An account's page offers its first transactions while it has none of its own, a new manual
 * account's opening balance included: one to add, or a statement to import.
 */

const h = vi.hoisted(() => ({
  transactions: [] as { transactionKey: number }[],
  importAvailable: true,
  myAccess: "owner" as "owner" | "read" | "write",
  source: "manual" as "manual" | "open_banking",
  importOpen: false,
  addOpen: false,
  bankUnavailableSince: null as null | string,
}));

const account = () => ({
  accountKey: 7,
  accountName: "Cash",
  myAccess: h.myAccess,
  source: h.source,
  isPrivate: false,
  isOwnedByViewer: true,
  balance: 100,
  appuserCurrencyBalance: 100,
  fxStatus: "exact",
  currencyKey: { code: "EUR" },
  accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
  accountFinancialInstitutionKey: null,
  creditCard: null,
  refreshedAt: null,
  balanceDerivedAt: null,
  bankUnavailableSince: h.bankUnavailableSince,
  syncStatus: null,
});

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/api/account/useAccount", () => ({
  default: () => ({ data: { account: account() }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [account()] }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccountTransactions", () => ({
  default: () => ({
    data: { transactions: h.transactions },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useBalanceSeries", () => ({
  default: () => ({
    data: {
      currencyCode: "EUR",
      points: [],
      completeness: {
        currencyCode: "EUR",
        isComplete: true,
        unconvertedAccounts: 0,
        unconvertedCurrencies: [],
      },
    },
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccountMetrics", () => ({
  default: () => ({
    data: { metrics: [] },
    isLoading: false,
    isPlaceholderData: false,
  }),
}));
vi.mock("@/lib/api/account/useAccountForecast", () => ({
  default: () => ({ data: { accounts: [] } }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.importAvailable,
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => {
    h.importOpen = isOpen;
    return null;
  },
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => {
    h.addOpen = isOpen;
    return null;
  },
}));
vi.mock("@/components/account/AccountTransactionsTable", () => ({
  default: () => <div data-testid="ledger" />,
}));
vi.mock("@/components/ui/ObjectHeader", () => ({
  ObjectHeader: ({
    title,
    actions,
    provenance,
  }: {
    title: string;
    actions?: ReactNode;
    provenance?: ReactNode;
  }) => (
    <header>
      <h1>{title}</h1>
      {provenance}
      {actions}
    </header>
  ),
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/account/ProjectedTransactions", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountMark", () => ({
  AccountMark: () => null,
}));
vi.mock("@/components/account/BalanceAsOf", () => ({
  BalanceAsOf: () => null,
}));
vi.mock("@/components/ui/FxStatusBadge", () => ({ FxStatusBadge: () => null }));
vi.mock("@/components/ui/DataProvenance", () => ({
  DataProvenance: () => null,
}));

afterEach(() => {
  cleanup();
  h.transactions = [];
  h.importAvailable = true;
  h.myAccess = "owner";
  h.source = "manual";
  h.importOpen = false;
  h.addOpen = false;
  h.bankUnavailableSince = null;
});

function renderPage() {
  const empty = {} as never;
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <AccountClient
        accountId={7}
        serverRenderedAt={0}
        initialAccountData={empty}
        initialAccountsData={empty}
        initialTransactionsData={empty}
        initialConfigsData={empty}
        initialAccountMetricsData={empty}
        initialForecastData={empty}
      />
    </NextIntlClientProvider>,
  );
}

test("an account with no transactions offers a statement to import beside one to add", async () => {
  renderPage();

  await userEvent.click(
    screen.getByRole("button", { name: "Import a statement" }),
  );
  assert.equal(h.importOpen, true);
  await userEvent.click(
    screen.getByRole("button", { name: "Add transaction" }),
  );
  assert.equal(h.addOpen, true);
});

test("a manual account with only its opening balance still offers its first transactions", async () => {
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  screen.getByTestId("ledger");
  screen.getByText(commonMessages["first-transactions-prompt"]);
  await userEvent.click(
    screen.getByRole("button", { name: "Import a statement" }),
  );
  assert.equal(h.importOpen, true);
});

test("once a real transaction is there, the offer is gone", () => {
  h.transactions = [{ transactionKey: 12 }, { transactionKey: -7 }];
  renderPage();

  assert.equal(
    screen.queryByText(commonMessages["first-transactions-prompt"]),
    null,
  );
  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
});

test("without statement imports on the server, only adding is offered, and the prompt says so", () => {
  h.importAvailable = false;
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  screen.getByText(commonMessages["first-transactions-prompt-no-import"]);
  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
});

test("an account shared to view only offers neither", () => {
  h.myAccess = "read";
  renderPage();

  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
  assert.equal(screen.queryByRole("button", { name: "Add transaction" }), null);
});

test("a bank-linked account before its first sync is not asked for rows the sync will bring", () => {
  h.source = "open_banking";
  // The API lists the opening balance for any account with no transactions yet, linked or not.
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  screen.getByTestId("ledger");
  assert.equal(
    screen.queryByText(commonMessages["first-transactions-prompt"]),
    null,
  );
  assert.equal(
    screen.queryByRole("button", { name: "Import a statement" }),
    null,
  );
});

test("an account its bank no longer gives access to says so on its page, with since when", () => {
  h.source = "open_banking";
  h.bankUnavailableSince = "2026-12-01T06:00:00.000Z";
  renderPage();

  assert.match(
    screen.getByTestId("account-bank-unavailable").textContent ?? "",
    /has not been available at your bank since Dec 1, 2026/,
  );
});

test("an account its bank still gives access to says nothing of the kind", () => {
  h.source = "open_banking";
  renderPage();

  assert.equal(screen.queryByTestId("account-bank-unavailable"), null);
});
