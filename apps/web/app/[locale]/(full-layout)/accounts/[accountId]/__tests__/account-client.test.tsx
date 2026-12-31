// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { inspectionViewport } from "@/lib/analytics/inspection-test-utils";
import { setStoredPrivacyMode } from "@/lib/privacy/privacy-test-utils";

import commonMessages from "../../../../../../messages/en/common.json";
import AccountClient from "../account-client";

/*
 * An account's page offers its first transactions while it has none of its own, a new manual
 * account's opening balance included: a statement to import, one to add, or the bank to connect
 * instead.
 */

vi.mock("@/components/activation/useFirstAccountChoices", () => ({ useConfirmedWriter: () => true }));

const h = vi.hoisted(() => ({
  forecast: null as ReturnType<typeof forecast> | null,
  forecastError: false,
  transactions: [] as { transactionKey: number }[],
  importAvailable: true,
  track: vi.fn(),
  hidden: false,
  instanceKnown: true,
  myAccess: "owner" as "owner" | "read" | "write",
  source: "manual" as "manual" | "open_banking",
  importOpen: false,
  addOpen: false,
  editSheet: null as null | Record<string, unknown>,
  recalculating: null as null | { accountKey: number; accountName: string },
  bankOpen: false,
  simplefinOpen: false,
  bankSyncProviders: ["enable_banking"] as string[],
  householdViewer: false,
  householdLoading: false,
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
  accountType: "CASH",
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
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.householdViewer,
    canWrite: !h.householdViewer && !h.householdLoading,
  }),
}));
vi.mock("@/lib/analytics/useInspectionScope", () => ({ useInspectionScope: () => "reader" }));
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
      points: h.forecast ? [{ balance: 100 }] : [],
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
  default: () => ({ data: h.forecast ?? { accounts: [] }, isError: h.forecastError }),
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
vi.mock("@/components/account/AccountEditSheet", () => ({
  default: (props: Record<string, unknown>) => {
    h.editSheet = props;
    return null;
  },
}));
vi.mock("@/components/account/AccountRecalculateDialog", () => ({
  AccountRecalculateDialog: (props: NonNullable<typeof h.recalculating>) => {
    h.recalculating = props;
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
  accountType: "CASH",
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
    aside,
    note,
  }: {
    title: string;
    actions?: ReactNode;
    provenance?: ReactNode;
    aside?: ReactNode;
    note?: ReactNode;
  }) => (
    <header>
      <h1>{title}</h1>
      {provenance}
      {actions}
      {note}
      {aside}
    </header>
  ),
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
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
  vi.unstubAllGlobals();
  h.transactions = [];
  h.forecast = null;
  h.forecastError = false;
  setStoredPrivacyMode(false);
  vi.restoreAllMocks();
  h.track.mockClear();
  h.hidden = false;
  h.instanceKnown = true;
  h.importAvailable = true;
  h.myAccess = "owner";
  h.source = "manual";
  h.importOpen = false;
  h.addOpen = false;
  h.editSheet = null;
  h.recalculating = null;
  h.bankOpen = false;
  h.simplefinOpen = false;
  h.bankSyncProviders = ["enable_banking"];
  h.householdViewer = false;
  h.householdLoading = false;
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
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ isIntersecting: true, intersectionRatio: 1 }]); }
    disconnect() {}
  });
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

function forecast(deficit = 5) {
  const start = Date.now();
  const day = (i: number) => new Date(start + i * 86400000).toISOString().slice(0, 10);
  const points = Array.from({ length: 30 }, (_, i) => ({
    date: day(i),
    balance: i === 0 ? 20 : i === 1 ? -deficit : -deficit - 10,
  }));
  const item = { accountKey: 7, currency: "EUR" };
  return {
    days: 30,
    from: day(0),
    accounts: [{
      ...item, complete: true, openingBalance: 100, points, lowPoint: points[2],
      projected: [
        { ...item, date: day(0), seriesKey: 1, name: "Utilities", amount: 80 },
        { ...item, date: day(1), seriesKey: 2, name: "Transit", amount: 20 + deficit },
        { ...item, date: day(2), seriesKey: 3, name: "Later bill", amount: 10 },
      ],
    }],
  };
}

test("a viewer can open the contributing payments even with no ledger rows, then dismiss only this forecast warning", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const visible = inspectionViewport();
  h.forecast = forecast();
  h.myAccess = "read";
  h.householdViewer = true;
  const user = userEvent.setup();
  const view = renderPage();
  assert.match(view.container.textContent ?? "", /−€5\.00/);
  const review = screen.getByRole("button", { name: "Review payments" });
  const expected = (action: string) => ["in_app_nudge_interacted", { nudge: "forecast_shortfall", action }];
  visible(review.parentElement!, 0);
  assert.deepEqual(h.track.mock.calls, []);
  visible(review.parentElement!);
  visible(review.parentElement!);
  review.focus();
  await user.keyboard("{Enter}");
  const payments = within(screen.getByRole("dialog", { name: /Payments through/ }));
  assert.deepEqual(payments.getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent), ["Utilities", "Transit"]);
  assert.equal(payments.queryByText("Later bill"), null);
  const rows = payments.getByRole("list");
  assert.deepEqual(h.track.mock.calls, ["shown", "clicked"].map(expected));
  window.dispatchEvent(new Event("blur"));
  visible(rows);
  await user.keyboard("{Escape}");
  await user.click(review);
  const retry = within(screen.getByRole("dialog")).getByRole("list");
  visible(retry);
  visible(retry);
  assert.deepEqual(h.track.mock.calls, ["shown", "clicked", "clicked", "completed"].map(expected));
  await user.keyboard("{Escape}");
  assert.equal(document.activeElement, review);
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  assert.deepEqual(h.track.mock.calls.at(-1), expected("dismissed"));
  h.forecast = forecast();
  view.rerender(pageElement());
  assert.equal(option("Review payments"), null);
  assert.match(view.container.textContent ?? "", /−€15\.00/);
  h.forecast = forecast(7);
  view.rerender(pageElement());
  assert.ok(option("Review payments"));
  assert.match(view.container.textContent ?? "", /−€7\.00/);
  h.listed = false;
  view.rerender(pageElement());
  assert.equal(option("Review payments"), null);
});

test("hidden amounts and a failed refresh suppress the shortfall even with cached data", () => {
  h.forecast = forecast();
  setStoredPrivacyMode(true);
  const view = renderPage();
  assert.equal(option("Review payments"), null);
  assert.doesNotMatch(view.container.innerHTML, /below zero|5\.00/);
  h.forecastError = true;
  setStoredPrivacyMode(false);
  view.rerender(pageElement());
  assert.equal(option("Review payments"), null);
  assert.equal(h.track.mock.calls.some(([, event]) => event.nudge === "forecast_shortfall"), false);
});

test("the account's own menu edits it and recalculates its balances, like its row in the list", async () => {
  h.importAvailable = false;
  h.source = "open_banking";
  renderPage();

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
  await waitFor(() => assert.equal(h.editSheet?.isOpen, true));
  const { accountKey, accountName, isOwner, cardChangesDates } = h.editSheet!;
  assert.deepEqual(
    { accountKey, accountName, isOwner, cardChangesDates },
    { accountKey: 7, accountName: "Cash", isOwner: true, cardChangesDates: true },
  );

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Recalculate balances" }),
  );
  await waitFor(() => assert.equal(h.recalculating?.accountKey, 7));
  assert.equal(h.recalculating?.accountName, "Cash");
});

test("an account shared to view only, or read by a household viewer, offers no menu to change it", () => {
  h.importAvailable = false;
  h.myAccess = "read";
  renderPage();
  assert.equal(screen.queryByRole("button", { name: "Actions" }), null);
  cleanup();

  h.myAccess = "owner";
  h.householdViewer = true;
  renderPage();
  assert.equal(screen.queryByRole("button", { name: "Actions" }), null);
});

test("nothing to change is offered until the household has loaded", () => {
  h.importAvailable = false;
  h.householdLoading = true;
  renderPage();

  assert.equal(screen.queryByRole("button", { name: "Actions" }), null);
});
