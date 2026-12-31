// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { parseTransactionReportScope } from "@/lib/account/transaction-report-scope";

import commonMessages from "../../../../../../messages/en/common.json";
import transactionMessages from "../../../../../../messages/en/transactions.json";
import AccountTransactionsClient from "../../[accountId]/transactions/account-transactions-client";
import AccountsTransactionsClient from "../transactions-client";

/*
 * The merchant filter lives in the address and is answered by the server: what is typed there is
 * in the list's requests, on the household's list and on one account's.
 */

const h = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/lib/api/api", () => ({ default: { get: h.get } }));
vi.mock("next/navigation", async (original) => {
  const React = await import("react");
  const subscribe = (listener: () => void) => {
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  };
  return {
    ...(await original<typeof import("next/navigation")>()),
    useSearchParams: () =>
      new URLSearchParams(
        React.useSyncExternalStore(subscribe, () => window.location.search),
      ),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/household/useMemberFilter", () => ({
  useMemberFilter: () => ({ memberKeys: undefined }),
}));
vi.mock("@/lib/household/useHouseholdMembers", () => ({
  useHouseholdMembers: () => ({ members: [] }),
}));
vi.mock("@/lib/api/tag/useTags", () => ({
  default: () => ({ data: { tags: [] } }),
}));
const account = { accountKey: 7, accountName: "Daily" };
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [account] }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccount", () => ({
  default: () => ({ data: { account }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccountForecast", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    data: { categories: [], transactionTypes: [] },
    isLoading: false,
  }),
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => true,
}));
vi.mock("@/components/account/TransactionsLead", () => ({
  TransactionsLead: () => null,
}));
vi.mock("@/components/account/FirstSpendingInsight", () => ({
  FirstSpendingInsight: () => null,
}));
vi.mock("@/components/account/AccountsFreshness", () => ({
  default: () => null,
}));
vi.mock("@/components/household/MemberFilterSelect", () => ({
  MemberFilterControl: () => null,
}));
vi.mock("@/components/onboarding/AccountsTransactionsOnboarding", () => ({
  AccountsTransactionsOnboarding: () => null,
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: () => null,
}));

const nativeReplaceState = window.history.replaceState.bind(window.history);

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // As Next does: a written address reaches `useSearchParams`.
  vi.spyOn(window.history, "replaceState").mockImplementation(
    (state, unused, url) => {
      nativeReplaceState(state, unused, url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
  );
  // One row answers "is there any transaction at all?"; the filtered lists are empty.
  h.get.mockImplementation(async (_url, { params }) => ({
    data: {
      nextCursor: null,
      total: 0,
      transactions: params.limit === 1 ? [{ transactionKey: 1 }] : [],
    },
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  h.get.mockReset();
});

const range = { from: new Date(2026, 9, 1), to: new Date(2026, 11, 1) };
const seeded = {
  serverRenderedAt: Date.now(),
  initialTransactionsData: { transactions: [] } as never,
  initialConfigsData: {} as never,
  defaultDateRange: range,
};

function open(address: string, page: "household" | "account" = "household") {
  nativeReplaceState(null, "", address);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...transactionMessages }}
      >
        {page === "household" ? (
          <AccountsTransactionsClient
            {...seeded}
            initialAccountsData={{ accounts: [] } as never}
            initialAnyTransactionsData={
              { transactions: [{ transactionKey: 1 }] } as never
            }
            reportScope={parseTransactionReportScope(
              Object.fromEntries(new URL(window.location.href).searchParams),
            )}
          />
        ) : (
          <AccountTransactionsClient
            {...seeded}
            accountId={7}
            showUnreviewedOnly={false}
            initialAccountData={{} as never}
            initialForecastData={{} as never}
            hasAnyTransactions
          />
        )}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** Every list request sent so far, without the "any transaction" one. */
const requests = () =>
  h.get.mock.calls
    .map(
      ([url, config]): Record<string, unknown> => ({ url, ...config.params }),
    )
    .filter((request) => !("limit" in request));
const searched = () =>
  requests().flatMap((request) => request.merchantSearch ?? []);
const openFilters = async () =>
  userEvent.click(
    (await screen.findAllByRole("button", { name: "Filters" }))[0],
  );
const field = () =>
  screen.findByRole<HTMLInputElement>("textbox", { name: "Merchant" });
const chip = () => screen.queryAllByRole("button", { name: /Remove.*Merchant/ });

test("typing a merchant asks the server once and is kept in the address", async () => {
  open("/en/accounts/transactions?keep=yes");
  await openFilters();
  await userEvent.type(await field(), " Café ");

  await waitFor(() => assert.deepEqual(searched(), ["Café"]));
  const address = new URL(window.location.href).searchParams;
  assert.equal(address.get("merchant"), "Café");
  assert.equal(address.get("keep"), "yes");
  // What was typed stays as typed while it is searched.
  assert.equal((await field()).value, " Café ");
});

test("one account's list sends it to that account's own request", async () => {
  open("/en/accounts/7/transactions?merchant=Continente", "account");

  await waitFor(() => assert.deepEqual(searched(), ["Continente"]));
  assert.equal(requests()[0].url, "/v1/account/7/transaction");
});

test("a link's merchant shows in the field and as a chip, whose button removes it", async () => {
  open("/en/accounts/transactions?merchant=Continente");
  await waitFor(() => assert.deepEqual(searched(), ["Continente"]));

  await waitFor(() => assert.ok(chip().length > 0));
  await userEvent.click(chip()[0]);

  assert.equal(window.location.search, "");
  await waitFor(() => assert.equal(chip().length, 0));
  await openFilters();
  assert.equal((await field()).value, "");
});

test("Clear all removes it, even when it was only just typed", async () => {
  open("/en/accounts/transactions?merchant=Continente");
  await openFilters();
  await userEvent.type(await field(), " Lisboa");
  await userEvent.click(screen.getByRole("button", { name: "Clear all" }));

  assert.equal((await field()).value, "");
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  assert.equal(window.location.search, "");
  assert.equal(searched().includes("Continente Lisboa"), false);
});

test("the field follows an address changed from elsewhere", async () => {
  open("/en/accounts/transactions?merchant=Continente");
  await openFilters();
  await field();
  act(() => window.history.replaceState(null, "", "/en/accounts/transactions"));

  assert.equal((await field()).value, "");
});

test("it narrows a report's rows instead of replacing the report's merchants", async () => {
  open(
    "/en/accounts/transactions?fromDate=2026-07-01T00:00:00.000Z&toDate=2026-07-20T00:00:00.000Z&statuses=BOOKED&merchantKeys=51,52&merchant=Lisboa",
  );

  await waitFor(() => assert.equal(requests().length, 1));
  assert.equal(requests()[0].merchantKeys, "51,52");
  assert.equal(requests()[0].merchantSearch, "Lisboa");
});

test("all matching rows are not offered while a new filter still shows the previous ones", async () => {
  const row = (transactionKey: number) => ({
    transactionKey,
    transactionDate: "2026-11-02T00:00:00.000Z",
    description: `Row ${transactionKey}`,
    settlementAmount: -10,
    accountKey: account,
    settlementCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -10,
    appuserCurrencyKey: { code: "EUR" },
    appuserTransactionCategories: [],
    reviewed: true,
    hidden: false,
  });
  let answer = () => {};
  h.get.mockImplementation(async (_url, { params }) => {
    if (params.merchantSearch === "Lisboa")
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
    return {
      data: { nextCursor: null, total: 9, transactions: [row(1), row(2)] },
    };
  });
  const { "select-page": SELECT_PAGE } = transactionMessages.transactionBulk;
  const selectPage = () =>
    userEvent.click(screen.getByRole("checkbox", { name: SELECT_PAGE }));
  const offers = () =>
    screen.queryAllByRole("button", {
      name: "Select all 9 matching transactions",
    }).length;

  open("/en/accounts/transactions?merchant=Porto");
  await screen.findAllByText("Row 1");
  await selectPage();
  await waitFor(() => assert.equal(offers(), 1));

  act(() =>
    window.history.replaceState(null, "", "/en/accounts/transactions?merchant=Lisboa"),
  );
  await waitFor(() => assert.ok(searched().includes("Lisboa")));
  await selectPage();
  assert.equal(screen.getAllByRole("checkbox", { checked: true }).length, 3);
  assert.equal(offers(), 0);

  await act(async () => answer());
  await waitFor(() =>
    assert.equal(screen.queryAllByRole("checkbox", { checked: true }).length, 0),
  );
  await selectPage();
  await waitFor(() => assert.equal(offers(), 1));
});
