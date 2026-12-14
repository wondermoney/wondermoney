// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { DateRange } from "react-day-picker";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../../messages/en/common.json";
import AccountsTransactionsClient from "../transactions-client";

/*
 * The first-run state ("add your first transactions") is for a household with no transaction at
 * all. A filter that matches nothing keeps the ledger and its filters, so the person can clear it;
 * a household whose rows are all older than the default 60 days gets the ledger and its dates.
 */

type TableFilters = {
  accountKeys: string[];
  categoryKeys: string[];
  needsReview: boolean;
  tagKeys: string[];
  transactionTypes: string[];
};

const h = vi.hoisted(() => ({
  get: vi.fn(),
  /** What the API does when the add dialog saves. */
  create: null as null | (() => void),
}));

vi.mock("@/lib/api/api", () => ({ default: { get: h.get } }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/household/useMemberFilter", () => ({
  useMemberFilter: () => ({ memberKeys: undefined }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: [{ accountKey: 1, accountName: "Daily" }] },
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    data: { categories: [], transactionTypes: [] },
    isLoading: false,
  }),
}));
// The table's own filters and empty message have their own tests; here it shows what the page
// hands it, and reports filters the way the real table does.
vi.mock("@/components/account/AccountTransactionsTable", () => ({
  default: (props: {
    transactions: { transactionKey: number }[];
    onServerFiltersChange?: (filters: TableFilters) => void;
    setTransactionDateRange?: (range?: DateRange) => void;
  }) => {
    const filter = (categoryKeys: string[]) =>
      props.onServerFiltersChange?.({
        accountKeys: [],
        categoryKeys,
        needsReview: false,
        tagKeys: [],
        transactionTypes: [],
      });
    return (
      <section aria-label="Ledger">
        <p>
          {props.transactions.length === 0
            ? "No matching rows"
            : `${props.transactions.length} rows`}
        </p>
        <button type="button" onClick={() => filter(["7"])}>
          Filter Groceries
        </button>
        <button type="button" onClick={() => filter([])}>
          Clear filter
        </button>
        <button
          type="button"
          onClick={() =>
            props.setTransactionDateRange?.({
              from: new Date(2020, 0, 1),
              to: new Date(2020, 11, 31),
            })
          }
        >
          Pick 2020
        </button>
      </section>
    );
  },
}));
vi.mock("@/components/account/TransactionsLead", () => ({
  TransactionsLead: () => null,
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
// The dialog's form has its own tests; here saving does what its success does: the API holds the
// new row, and the app's own invalidation refreshes what shows it.
vi.mock("@/components/account/AccountTransactionAddModal", async () => {
  const { useQueryClient } = await import("@tanstack/react-query");
  const { invalidateAccounts } = await import("@/lib/utils/queryInvalidation");
  return {
    default: function FakeAddModal(props: {
      isOpen: boolean;
      setOpen: (open: boolean) => void;
    }) {
      const queryClient = useQueryClient();
      return props.isOpen ? (
        <button
          type="button"
          onClick={async () => {
            h.create?.();
            await invalidateAccounts(queryClient);
            props.setOpen(false);
          }}
        >
          Save transaction
        </button>
      ) : null;
    },
  };
});
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  h.get.mockReset();
  h.create = null;
});

const row = (transactionKey: number) => ({ transactionKey });
// A copy: the API's rows change when the add dialog saves, and a response must not change with them.
const page = (transactions: { transactionKey: number }[]) => ({
  transactions: [...transactions],
  total: transactions.length,
  nextCursor: null,
});

/**
 * The API: `all` for the "any transaction" request, `window` for the default range, `old` for
 * 2020, and nothing for the Groceries filter.
 */
function serve({
  all,
  window,
  old = [],
}: {
  all: { transactionKey: number }[];
  window: { transactionKey: number }[];
  old?: { transactionKey: number }[];
}) {
  h.get.mockImplementation(
    async (_url: string, config: { params: Record<string, unknown> }) => {
      const { params } = config;
      // Read on every request, so a row the add dialog saves shows up in the next fetch.
      if (params.limit === 1) return { data: page(all.slice(0, 1)) };
      if (params.categoryKeys) return { data: page([]) };
      const from = new Date(String(params.fromDate));
      return { data: page(from.getFullYear() === 2020 ? old : window) };
    },
  );
  return { all, window };
}

function renderPage(
  {
    all,
    window,
  }: {
    all: { transactionKey: number }[];
    window: { transactionKey: number }[];
  },
  { anyFailed = false } = {},
) {
  // The app's queries stay fresh for a minute, so a seeded key never refetches on its own.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={commonMessages}>
        <AccountsTransactionsClient
          serverRenderedAt={Date.now()}
          initialAccountsData={{ accounts: [] } as never}
          initialTransactionsData={page(window) as never}
          initialAnyTransactionsData={
            anyFailed ? undefined : (page(all.slice(0, 1)) as never)
          }
          initialConfigsData={{} as never}
          defaultDateRange={{
            from: new Date(2026, 9, 1),
            to: new Date(2026, 11, 1),
          }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const firstRun = () =>
  screen.queryByText(commonMessages["accounts-transactions-empty-description"]);

test("a filter matching nothing keeps the ledger and its filters, and clearing it brings the rows back", async () => {
  renderPage(serve({ all: [row(1)], window: [row(1), row(2)] }));
  screen.getByText("2 rows");

  await userEvent.click(screen.getByRole("button", { name: "Filter Groceries" }));

  await waitFor(() => screen.getByText("No matching rows"));
  assert.equal(firstRun(), null);
  assert.equal(
    h.get.mock.calls.some(([, config]) => config.params.categoryKeys === "7"),
    true,
  );

  await userEvent.click(screen.getByRole("button", { name: "Clear filter" }));

  await waitFor(() => screen.getByText("2 rows"));
  assert.equal(firstRun(), null);
});

test("a household whose rows are all older than the default window sees the ledger and its dates", async () => {
  renderPage(serve({ all: [row(1)], window: [], old: [row(1)] }));

  screen.getByText("No matching rows");
  assert.equal(firstRun(), null);

  await userEvent.click(screen.getByRole("button", { name: "Pick 2020" }));

  await waitFor(() => screen.getByText("1 rows"));
});

test("a household with no transactions at all sees the first-run state", () => {
  renderPage(serve({ all: [], window: [] }));

  assert.notEqual(firstRun(), null);
  assert.equal(screen.queryByRole("region", { name: "Ledger" }), null);
});

test("a household whose only rows are opening balances keeps the ledger when a filter matches nothing", async () => {
  // An empty manual account lists a synthetic opening balance, under a negative key.
  renderPage(serve({ all: [row(-3)], window: [row(-3)] }));
  screen.getByText("1 rows");

  await userEvent.click(screen.getByRole("button", { name: "Filter Groceries" }));

  await waitFor(() => screen.getByText("No matching rows"));
  assert.equal(firstRun(), null);
});

test("a first transaction added from the first-run state brings in the ledger with its row", async () => {
  const api = serve({ all: [], window: [] });
  renderPage(api);
  assert.notEqual(firstRun(), null);
  h.create = () => {
    api.all.push(row(5));
    api.window.push(row(5));
  };

  await userEvent.click(
    screen.getByRole("button", {
      name: commonMessages["accounts-transactions-empty-add-first"],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save transaction" }));

  await waitFor(() => screen.getByText("1 rows"));
  assert.equal(firstRun(), null);
});

test("when the server cannot tell whether there is any transaction, an empty list keeps the ledger", async () => {
  serve({ all: [], window: [] });
  const answer = h.get.getMockImplementation()!;
  h.get.mockImplementation(
    async (url: string, config: { params: Record<string, unknown> }) => {
      if (config.params.limit === 1) throw new Error("unavailable");
      return answer(url, config);
    },
  );
  renderPage({ all: [], window: [] }, { anyFailed: true });

  await waitFor(() => screen.getByText("No matching rows"));
  assert.equal(firstRun(), null);
});
