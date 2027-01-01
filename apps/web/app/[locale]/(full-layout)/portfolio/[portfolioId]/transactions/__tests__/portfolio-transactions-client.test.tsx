// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useState } from "react";
import type { DateRange } from "react-day-picker";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../../../messages/en/common.json";
import AggregateTransactionsClient from "../../../transactions/portfolio-transactions-client";
import PortfolioTransactionsClient from "../portfolio-transactions-client";

/*
 * One portfolio's transactions: the page opens on the server's rows for the last 60 days, fetches
 * any other range picked, and loads further pages on "Load more".
 */

const h = vi.hoisted(() => ({
  get: vi.fn(),
  table: null as null | {
    transactions: unknown[];
    serverTotal?: number;
    setTransactionDateRange?: (range?: DateRange) => void;
    footerActions?: ReactNode;
    bodyPlaceholder?: ReactNode;
    onTypeFilterChange?: (types: string[]) => void;
    onPortfolioFilterChange?: (ids: string[]) => void;
    onTickerFilterChange?: (ids: string[]) => void;
  },
}));

const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

vi.mock("@/lib/api/api", () => ({ default: { get: h.get } }));
// The table's own behaviour has its own tests; here it shows what the page hands it.
vi.mock("@/components/portfolio/PortfolioTransactionsTable", () => ({
  default: (props: NonNullable<typeof h.table>) => {
    h.table = props;
    return (
      <div>
        {props.bodyPlaceholder ?? (
          <p>{`${props.transactions.length} rows of ${props.serverTotal}`}</p>
        )}
        <button
          type="button"
          onClick={() =>
            props.setTransactionDateRange?.({
              from: new Date(2025, 0, 1),
              to: new Date(2025, 11, 31),
            })
          }
        >
          Pick 2025
        </button>
        {props.footerActions}
      </div>
    );
  },
}));
/** Like both dialogs: what it was doing is its own, and it refetches the page's trades when it is done. */
function WorkingDialog({ isOpen, name }: { isOpen: boolean; name: string }) {
  const client = useQueryClient();
  const [done, setDone] = useState(false);
  if (!isOpen) return null;
  return (
    <div role="dialog" aria-label={name}>
      {done ? (
        <p>1 trade saved</p>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDone(true);
            void client.invalidateQueries();
          }}
        >
          Save
        </button>
      )}
    </div>
  );
}
vi.mock("@/components/portfolio/PortfolioTransactionAddModal", () => ({
  default: ({ isOpen, trigger }: { isOpen: boolean; trigger?: ReactNode }) => (
    <>
      {trigger}
      <WorkingDialog isOpen={isOpen} name="Add" />
    </>
  ),
}));
vi.mock("@/components/portfolio/PortfolioTransactionImportModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => (
    <WorkingDialog isOpen={isOpen} name="Import" />
  ),
}));

afterEach(() => {
  cleanup();
  h.get.mockReset();
  h.table = null;
});

const row = (key: number) => ({
  transactionKey: key,
  transactionDate: new Date(Date.UTC(2026, 0, key)),
  financialTransactionTypeKey: { financialTransactionTypeKey: 1, name: "BUY" },
  financialAssetKey: { name: "Apple", symbol: "AAPL" },
  portfolioKey: { name: "Shares", portfolioKey: 7 },
});

const PORTFOLIOS = { portfolios: [{ portfolioKey: 7, name: "Shares" }] };
const ASSETS = [{ financialAssetKey: 1, symbol: "AAPL" }];
const NO_TRADES = { assets: [], transactions: [], nextCursor: null, total: 0 };

function renderPage(
  aggregate = false,
  hasAnyTransactions = true,
  {
    importOpen = false,
    trades = { transactions: [row(9), row(8)], nextCursor: "c1", total: 3 },
  }: { importOpen?: boolean; trades?: object } = {},
) {
  // The app's queries stay fresh for a minute, so a seeded key never refetches on its own.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={commonMessages}>
        {aggregate ? (
          <AggregateTransactionsClient
            serverRenderedAt={Date.now()}
            initialPortfoliosData={PORTFOLIOS as never}
            initialPortfoliosTransactionsData={trades as never}
            hasAnyTransactions={hasAnyTransactions}
            defaultDateRange={{
              from: new Date(2026, 0, 1),
              to: new Date(2026, 2, 1),
            }}
          />
        ) : (
          <PortfolioTransactionsClient
            portfolioId="7"
            serverRenderedAt={Date.now()}
            initialPortfolioTransactionsData={trades as never}
            hasAnyTransactions={hasAnyTransactions}
            defaultDateRange={{
              from: new Date(2026, 0, 1),
              to: new Date(2026, 2, 1),
            }}
            initialImportOpen={importOpen}
          />
        )}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return client;
}

/** What the API has, whichever page asks. */
function answer(trades: object) {
  h.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/transactions") ? trades : PORTFOLIOS,
  }));
}

function transactionRequests() {
  return h.get.mock.calls.filter(
    ([url]) => url === "/v1/portfolio/7/transactions",
  );
}

test("fetches a range picked after the server's default one", async () => {
  h.get.mockImplementation(async (url: string) =>
    url === "/v1/portfolio/7/holdings"
      ? { data: { holdings: [] } }
      : { data: { transactions: [row(1)], nextCursor: null, total: 1 } },
  );
  renderPage();
  screen.getByText("2 rows of 3");
  assert.equal(transactionRequests().length, 0);

  await userEvent.click(screen.getByRole("button", { name: "Pick 2025" }));

  await waitFor(() => screen.getByText("1 rows of 1"));
  const [, config] = transactionRequests()[0]!;
  assert.equal(new Date(config.params.fromDate).getFullYear(), 2025);
});

test("loads the next page with the server's cursor", async () => {
  h.get.mockImplementation(async (url: string) =>
    url === "/v1/portfolio/7/holdings"
      ? { data: { holdings: [] } }
      : { data: { transactions: [row(1)], nextCursor: null, total: null } },
  );
  renderPage();

  await userEvent.click(
    screen.getByRole("button", { name: commonMessages["load-more"] }),
  );

  await waitFor(() => screen.getByText("3 rows of 3"));
  assert.equal(transactionRequests()[0]![1].params.cursor, "c1");
  assert.equal(
    screen.queryByRole("button", { name: commonMessages["load-more"] }),
    null,
  );
});

test.each([false, true])(
  "keeps the filters usable while the selected range loads (aggregate: %s)",
  async (aggregate) => {
    h.get.mockImplementation(() => new Promise(() => {}));
    renderPage(aggregate);
    screen.getByText("2 rows of 3");
    await userEvent.click(screen.getByRole("button", { name: "Pick 2025" }));
    assert.equal(screen.queryByText("2 rows of 3"), null);
    assert.ok(screen.getByRole("button", { name: "Pick 2025" }));
    assert.ok(screen.getByText(commonMessages.loading));
    assert.equal(
      screen.queryByRole("button", { name: commonMessages["load-more"] }),
      null,
    );
  },
);

test("fetches types and asset IDs instead of seeding a newly filtered query with server rows", async () => {
  h.get.mockResolvedValue({
    data: { transactions: [row(1)], nextCursor: null, total: 1 },
  });
  renderPage();
  await act(async () => h.table?.onTypeFilterChange?.(["OFFER"]));
  await waitFor(() => assert.equal(transactionRequests().length, 1));
  assert.equal(transactionRequests()[0]![1].params.type, "OFFER");
  await act(async () => h.table?.onTickerFilterChange?.(["8"]));
  await waitFor(() => assert.equal(transactionRequests().length, 2));
  assert.equal(transactionRequests()[1]![1].params.assetId, "8");
  assert.equal(h.table?.serverTotal, 1);
});

test("refetches the aggregate server seed for type and portfolio filters and retains an empty filtered table", async () => {
  h.get.mockResolvedValue({
    data: { transactions: [], nextCursor: null, total: 0 },
  });
  renderPage(true, false);
  await act(async () => h.table?.onTypeFilterChange?.(["DIVIDEND"]));
  await waitFor(() => screen.getByText("0 rows of 0"));
  await act(async () => h.table?.onPortfolioFilterChange?.(["9"]));
  await waitFor(() => assert.equal(h.get.mock.calls.length, 2));
  const [url, config] = h.get.mock.calls[1]!;
  assert.equal(url, "/v1/portfolio/transactions");
  assert.equal(config.params.type, "DIVIDEND");
  assert.equal(config.params.portfolio, "9");
  assert.equal(h.table?.serverTotal, 0);
});

test.each([false, true])(
  "says there are trades on other dates and shows them all, also after an import into an empty portfolio (aggregate: %s)",
  async (aggregate) => {
    h.get.mockImplementation(async (url: string, config) =>
      url.endsWith("/holdings")
        ? { data: { holdings: [] } }
        : {
            data: {
              assets: [{ financialAssetKey: 1, symbol: "AAPL" }],
              nextCursor: null,
              ...(config.params.fromDate
                ? { transactions: [], total: 0 }
                : { transactions: [row(1)], total: 1 }),
            },
          },
    );
    // The server had seen no trades when it rendered the page.
    renderPage(aggregate, false);
    await userEvent.click(screen.getByRole("button", { name: "Pick 2025" }));
    await screen.findByText(commonMessages["portfolio-transactions-other-dates"]);

    await userEvent.click(
      screen.getByRole("button", {
        name: commonMessages["portfolio-transactions-show-all"],
      }),
    );

    await screen.findByText("1 rows of 1");
    const { params } = h.get.mock.calls.at(-1)![1];
    assert.deepEqual([params.fromDate, params.toDate], [undefined, undefined]);
  },
);

test("an empty list with a filter on says nothing of other dates", async () => {
  h.get.mockResolvedValue({
    data: { assets: [{ financialAssetKey: 1, symbol: "AAPL" }], transactions: [], nextCursor: null, total: 0 },
  });
  renderPage();
  await act(async () => h.table?.onTypeFilterChange?.(["DIVIDEND"]));
  await screen.findByText("0 rows of 0");
});

const addFirst = {
  name: commonMessages["portfolio-transactions-empty-add-first"],
};

test("an import into an empty portfolio keeps showing its result when the trades come in", async () => {
  answer({ assets: ASSETS, transactions: [row(1)], nextCursor: null, total: 1 });
  renderPage(false, false, { importOpen: true, trades: NO_TRADES });
  assert.ok(screen.getByRole("button", addFirst));

  await userEvent.click(screen.getByRole("button", { name: "Save" }));

  await screen.findByText("1 rows of 1");
  assert.equal(screen.getByRole("dialog").textContent, "1 trade saved");
});

test.each([false, true])(
  "the form for a first trade stays when the list takes the empty page's place (aggregate: %s)",
  async (aggregate) => {
    answer({ assets: ASSETS, transactions: [row(1)], nextCursor: null, total: 1 });
    renderPage(aggregate, false, { trades: NO_TRADES });
    await userEvent.click(screen.getByRole("button", addFirst));

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("1 rows of 1");
    assert.equal(screen.getByRole("dialog").textContent, "1 trade saved");
  },
);

test.each([false, true])(
  "says there is nothing yet once the only trade is deleted, not that others exist (aggregate: %s)",
  async (aggregate) => {
    answer(NO_TRADES);
    const client = renderPage(aggregate, true, {
      trades: { assets: ASSETS, transactions: [row(9)], nextCursor: null, total: 1 },
    });
    screen.getByText("1 rows of 1");

    await act(() => client.invalidateQueries());

    assert.ok(await screen.findByRole("button", addFirst));
    assert.equal(
      screen.queryByText(commonMessages["portfolio-transactions-other-dates"]),
      null,
    );
  },
);

test.each([false, true])(
  "takes the server's word for trades on other dates when the API names no assets (aggregate: %s)",
  (aggregate) => {
    renderPage(aggregate, true, {
      trades: { transactions: [], nextCursor: null, total: 0 },
    });
    assert.ok(screen.getByText(commonMessages["portfolio-transactions-other-dates"]));
  },
);

test.each(["viewer", "loading"] as const)("offers no trade and no import while the reader is: %s", async (access) => {
  household.access = access;
  answer(NO_TRADES);
  for (const aggregate of [false, true]) {
    renderPage(aggregate, false, { importOpen: true, trades: NO_TRADES });
    assert.equal(screen.queryByRole("button", addFirst), null);
    assert.equal(screen.queryByRole("dialog"), null);
    cleanup();
    renderPage(aggregate);
    assert.equal(
      screen.queryByRole("button", { name: commonMessages["add-transaction"] }),
      null,
    );
    cleanup();
  }
});
