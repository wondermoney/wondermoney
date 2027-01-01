// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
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
vi.mock("@/components/portfolio/PortfolioTransactionAddModal", () => ({
  default: () => null,
}));
vi.mock("@/components/portfolio/PortfolioTransactionImportModal", () => ({
  default: () => null,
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

function renderPage(aggregate = false, hasAnyTransactions = true) {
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
            initialPortfoliosData={
              { portfolios: [{ portfolioKey: 7, name: "Shares" }] } as never
            }
            initialPortfoliosTransactionsData={{
              transactions: [row(9), row(8)] as never,
              nextCursor: "c1",
              total: 3,
            }}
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
            initialPortfolioTransactionsData={{
              transactions: [row(9), row(8)] as never,
              nextCursor: "c1",
              total: 3,
            }}
            hasAnyTransactions={hasAnyTransactions}
            defaultDateRange={{
              from: new Date(2026, 0, 1),
              to: new Date(2026, 2, 1),
            }}
          />
        )}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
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
