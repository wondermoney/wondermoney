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
 * account's opening balance included: a statement to import, one to add, or the bank to connect
 * instead.
 */

const h = vi.hoisted(() => ({
  transactions: [] as { transactionKey: number }[],
  importAvailable: true,
  track: vi.fn(),
  hidden: false,
  instanceKnown: true,
  myAccess: "owner" as "owner" | "read" | "write",
  source: "manual" as "manual" | "open_banking",
  importOpen: false,
  addOpen: false,
  bankOpen: false,
  simplefinOpen: false,
  bankSyncProviders: ["enable_banking"] as string[],
  householdViewer: false,
  canReview: true,
  accountError: null as null | { response: { status: number } },
  listed: true,
  bankUnavailableSince: null as null | string,
  closed: false,
  portfolios: {
    status: "success" as "error" | "loading" | "success",
    linkedAccountKeys: [] as number[],
  },
  portfoliosEnabled: [] as boolean[],
}));

const account = () => ({
  accountKey: 7,
  accountName: "Cash",
  myAccess: h.myAccess,
  source: h.source,
  closed: h.closed,
  isPrivate: false,
  isOwnedByViewer: h.myAccess === "owner",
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

vi.mock("@/lib/household/useIsHouseholdViewer", () => ({
  useIsHouseholdViewer: () => h.householdViewer,
}));
vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("@/lib/api/user-preferences/useAiHidden", () => ({ default: () => h.hidden }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/api/account/useAccount", () => ({
  default: () => ({
    data: { account: account(), canReviewBankConnection: h.canReview },
    error: h.accountError,
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: h.listed ? [account()] : [] },
    isLoading: false,
  }),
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
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: ({ enabled }: { enabled: boolean }) => {
    h.portfoliosEnabled.push(enabled);
    const { status, linkedAccountKeys } = h.portfolios;
    return {
      data:
        enabled && status === "success"
          ? {
              portfolios: linkedAccountKeys.map((accountKey, index) => ({
                portfolioKey: index + 1,
                accountLink: {
                  accountKey,
                  accountName: "Cash",
                  mode: "includes_holdings",
                },
              })),
            }
          : undefined,
      isSuccess: enabled && status === "success",
      isError: enabled && status === "error",
    };
  },
}));
vi.mock("@/lib/api/instance/useInstance", () => {
  const features = () => ({
    bankSync: h.instanceKnown,
    bankSyncProviders: h.bankSyncProviders,
    fileStorage: h.importAvailable,
  });
  return {
    useFeature: (select: (f: ReturnType<typeof features>) => boolean) =>
      select(features()),
    useConfirmedFeature: (
      select: (f: ReturnType<typeof features>) => boolean,
    ) => select(features()),
    useInstanceKnown: () => h.instanceKnown,
    useStatementImport: () => ({ maxBytes: 5000 }),
  };
});
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => {
    h.bankOpen = isOpen;
    return null;
  },
}));
vi.mock("@/components/settings/Connections/SimplefinConnectDialog", () => ({
  default: ({ open }: { open: boolean }) => {
    h.simplefinOpen = open;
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
    note,
  }: {
    title: string;
    actions?: ReactNode;
    provenance?: ReactNode;
    note?: ReactNode;
  }) => (
    <header>
      <h1>{title}</h1>
      {provenance}
      {actions}
      {note}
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
  h.track.mockClear();
  h.hidden = false;
  h.instanceKnown = true;
  h.importAvailable = true;
  h.myAccess = "owner";
  h.source = "manual";
  h.importOpen = false;
  h.addOpen = false;
  h.bankOpen = false;
  h.simplefinOpen = false;
  h.bankSyncProviders = ["enable_banking"];
  h.householdViewer = false;
  h.canReview = true;
  h.listed = true;
  h.accountError = null;
  h.bankUnavailableSince = null;
  h.closed = false;
  h.portfolios = { status: "success", linkedAccountKeys: [] };
  h.portfoliosEnabled = [];
  window.history.replaceState(null, "", "/en/accounts/7");
});

const option = (name: string) =>
  screen.queryByRole("button", { name: new RegExp(`^${name}`) });

function renderPage(initialStart?: string) {
  return render(pageElement(initialStart));
}

function pageElement(initialStart?: string) {
  const empty = {} as never;
  return (
    <NextIntlClientProvider
      locale="en"
      messages={commonMessages}
      timeZone="UTC"
    >
      <AccountClient
        accountId={7}
        serverRenderedAt={0}
        initialAccountData={empty}
        initialAccountsData={empty}
        initialTransactionsData={empty}
        initialConfigsData={empty}
        initialAccountMetricsData={empty}
        initialForecastData={empty}
        initialStart={initialStart}
      />
    </NextIntlClientProvider>
  );
}

test("an account with no transactions offers a statement to import, one to add, or the bank instead", async () => {
  renderPage();

  await userEvent.click(option("Import a statement")!);
  assert.equal(h.importOpen, true);
  await userEvent.click(option("Add a transaction")!);
  assert.equal(h.addOpen, true);
  await userEvent.click(option("Connect your bank instead")!);
  assert.equal(h.bankOpen, true);
  assert.deepEqual(h.track.mock.calls, [
    ["in_app_nudge_interacted", { action: "shown", nudge: "empty_account_actions" }],
    ["in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "import" }],
    ["in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "add" }],
    ["in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "connect" }],
  ]);
});

test("a manual account with only its opening balance lists the three ways to fill it, each with one line", async () => {
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  screen.getByTestId("ledger");
  const list = screen.getByTestId("empty-account-actions");
  const buttons = list.querySelectorAll("button");
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0], option("Add a transaction"));
  assert.match(buttons[1].textContent ?? "", /PDF.*CSV/);
  assert.equal(buttons[2], option("Connect your bank instead"));
  await userEvent.click(option("Import a statement")!);
  assert.equal(h.importOpen, true);
});

test("hiding AI keeps CSV import without advertising PDF", () => {
  h.hidden = true;
  renderPage();
  const choice = option("Import a statement")!;
  assert.match(choice.textContent ?? "", /CSV/);
  assert.doesNotMatch(choice.textContent ?? "", /PDF/);
});

test("once a real transaction is there, the list is gone", () => {
  h.transactions = [{ transactionKey: 12 }, { transactionKey: -7 }];
  renderPage();

  assert.equal(screen.queryByTestId("empty-account-actions"), null);
  assert.equal(option("Import a statement"), null);
});

test("without statement imports on the server, importing is left out", () => {
  h.importAvailable = false;
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  assert.equal(option("Import a statement"), null);
  assert.ok(option("Add a transaction"));
  assert.ok(option("Connect your bank instead"));
});

test("on a server whose only bank provider is SimpleFIN, connecting opens SimpleFIN; with none, it is left out", async () => {
  h.transactions = [{ transactionKey: -7 }];
  h.bankSyncProviders = ["simplefin"];
  renderPage();

  await userEvent.click(option("Connect your bank instead")!);
  assert.equal(h.simplefinOpen, true);
  assert.equal(h.bankOpen, false);

  cleanup();
  h.bankSyncProviders = [];
  renderPage();
  assert.equal(option("Connect your bank instead"), null);
  assert.ok(option("Add a transaction"));
});

test("an account shared to view only, or seen by a household viewer, offers none of them", () => {
  h.myAccess = "read";
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  assert.equal(screen.queryByTestId("empty-account-actions"), null);
  assert.equal(option("Add a transaction"), null);
  assert.equal(option("Connect your bank instead"), null);
});

test("a closed account offers none of them, and a ?start= link opens nothing on it", () => {
  h.closed = true;
  h.transactions = [{ transactionKey: -7 }];
  renderPage("add");

  assert.equal(screen.queryByTestId("empty-account-actions"), null);
  assert.equal(h.addOpen, false);
});

test("an account that holds an investment portfolio has started: no list, and the portfolios are asked for only for an empty manual account", () => {
  h.transactions = [{ transactionKey: -7 }];
  h.portfolios = { status: "success", linkedAccountKeys: [7] };
  renderPage();
  assert.equal(screen.queryByTestId("empty-account-actions"), null);

  cleanup();
  h.portfolios = { status: "success", linkedAccountKeys: [8] };
  renderPage();
  screen.getByTestId("empty-account-actions");

  cleanup();
  h.portfoliosEnabled = [];
  h.transactions = [{ transactionKey: 12 }];
  renderPage();
  assert.ok(h.portfoliosEnabled.length > 0);
  assert.ok(h.portfoliosEnabled.every((enabled) => !enabled));
});

test("the list waits for the portfolios, and shows anyway when they cannot be read", () => {
  h.transactions = [{ transactionKey: -7 }];
  h.portfolios = { status: "loading", linkedAccountKeys: [] };
  renderPage();
  assert.equal(screen.queryByTestId("empty-account-actions"), null);

  cleanup();
  h.portfolios = { status: "error", linkedAccountKeys: [] };
  renderPage();
  screen.getByTestId("empty-account-actions");
});

test("a bank-linked account before its first sync is not asked for rows the sync will bring", () => {
  h.source = "open_banking";
  // The API lists the opening balance for any account with no transactions yet, linked or not.
  h.transactions = [{ transactionKey: -7 }];
  renderPage();

  screen.getByTestId("ledger");
  assert.equal(screen.queryByTestId("empty-account-actions"), null);
  assert.equal(option("Import a statement"), null);
  assert.equal(option("Connect your bank instead"), null);
});

test("a link with ?start=add or ?start=import opens that, once, and leaves the address", () => {
  h.transactions = [{ transactionKey: -7 }];
  window.history.replaceState(null, "", "/en/accounts/7?start=add");
  h.instanceKnown = false;
  renderPage("add");

  assert.equal(h.addOpen, true);
  h.instanceKnown = true;
  assert.equal(window.location.search, "");

  cleanup();
  h.addOpen = false;
  renderPage("import");
  assert.equal(h.importOpen, true);
  assert.equal(h.addOpen, false);
});

test("a ?start= link opens nothing on an account the viewer cannot change, nor an import the server cannot take", () => {
  h.myAccess = "read";
  renderPage("add");
  assert.equal(h.addOpen, false);

  cleanup();
  h.myAccess = "owner";
  h.importAvailable = false;
  renderPage("import");
  assert.equal(h.importOpen, false);
});

test("only the holder of a manageable connection can follow the dated notice to settings", () => {
  h.source = "open_banking";
  h.bankUnavailableSince = "2026-12-01T06:00:00.000Z";
  const page = renderPage();
  const notice = screen.getByTestId("account-bank-unavailable");
  assert.match(notice.textContent ?? "", /Dec 1, 2026/);
  assert.match(notice.textContent ?? "", /stopped sharing.*closed/);
  const review = screen.getByRole("link", { name: "Review bank connections" });
  review.focus();
  assert.equal(document.activeElement, review);
  assert.equal(review.getAttribute("href"), "/settings?tab=connections");
  assert.equal(h.bankOpen, false);
  assert.equal(h.track.mock.calls.length, 0);

  h.bankUnavailableSince = null;
  page.rerender(pageElement());
  assert.ok(!screen.queryByTestId("account-bank-unavailable"));
  assert.equal(screen.queryByRole("link", { name: /bank connections/i }), null);
});

test.each([
  { myAccess: "write", canReview: false },
  { myAccess: "owner", canReview: false },
  { myAccess: "read", householdViewer: true },
  { myAccess: "read", canReview: false },
  { bankSyncProviders: ["simplefin"] },
  { instanceKnown: false },
  { closed: true },
] as const)(
  "gives guidance without an unusable control for %j",
  (overrides) => {
    h.source = "open_banking";
    h.bankUnavailableSince = "2026-12-01T06:00:00.000Z";
    Object.assign(h, overrides);
    renderPage();
    const notice = screen.getByTestId("account-bank-unavailable");
    assert.match(notice.textContent ?? "", /Check with the bank/);
    assert.equal(notice.querySelector("a, button"), null);
  },
);

test("a member with a read share can review their own bank connection", () => {
  h.source = "open_banking";
  h.myAccess = "read";
  h.bankUnavailableSince = "2026-12-01T06:00:00.000Z";
  renderPage();
  assert.ok(screen.getByRole("link", { name: "Review bank connections" }));
});

test("drops cached detail when access is lost", () => {
  h.source = "open_banking";
  h.bankUnavailableSince = "2026-12-01T06:00:00.000Z";
  const page = renderPage();
  h.accountError = { response: { status: 404 } };
  page.rerender(pageElement());
  assert.ok(!screen.queryByTestId("account-bank-unavailable"));
  h.accountError = null;
  h.listed = false;
  page.rerender(pageElement());
  assert.ok(!screen.queryByText("Cash"));
});

test("an account its bank still gives access to says nothing of the kind", () => {
  h.source = "open_banking";
  renderPage();

  assert.ok(!screen.queryByTestId("account-bank-unavailable"));
});
