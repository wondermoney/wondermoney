// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import type { DateRange } from "react-day-picker";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../../../messages/en/common.json";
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
  },
}));

vi.mock("@/lib/api/api", () => ({ default: { get: h.get } }));
// The table's own behaviour has its own tests; here it shows what the page hands it.
vi.mock("@/components/portfolio/PortfolioTransactionsTable", () => ({
  default: (props: NonNullable<typeof h.table>) => {
    h.table = props;
    return (
      <div>
        <p>{`${props.transactions.length} rows of ${props.serverTotal}`}</p>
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

function renderPage() {
  // The app's queries stay fresh for a minute, so a seeded key never refetches on its own.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={commonMessages}>
        <PortfolioTransactionsClient
          portfolioId="7"
          serverRenderedAt={Date.now()}
          initialPortfolioTransactionsData={{
            transactions: [row(9), row(8)] as never,
            nextCursor: "c1",
            total: 3,
          }}
          hasAnyTransactions
          defaultDateRange={{
            from: new Date(2026, 0, 1),
            to: new Date(2026, 2, 1),
          }}
        />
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
