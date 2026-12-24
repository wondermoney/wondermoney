// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

import enMessages from "../../messages/en/common.json";
import PortfolioHoldingDetailsModal from "./PortfolioHoldingDetailsModal";

const queries = vi.hoisted(() => ({
  totals: {} as Record<string, unknown>,
  transactions: {} as Record<string, unknown>,
  request: {} as Record<string, unknown>,
  table: {} as {
    transactions?: unknown[];
    onTypeFilterChange?: (types: string[]) => void;
    onPortfolioFilterChange?: (ids: string[]) => void;
  },
}));
vi.mock("@/lib/api/portfolio/useHoldingTotals", () => ({
  default: () => queries.totals,
}));
vi.mock("@/lib/api/portfolio/useHoldingTransactions", () => ({
  default: (params: Record<string, unknown>) => {
    queries.request = params;
    return queries.transactions;
  },
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("./PortfolioTransactionsTable", () => ({
  default: (props: { transactions: unknown[]; footerActions?: ReactNode }) => {
    queries.table = props;
    return (
      <>
        <p>{`${props.transactions.length} trades listed`}</p>
        {props.footerActions}
      </>
    );
  },
}));
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: () => ({
    data: { portfolios: [{ portfolioKey: 7, name: "Shares" }] },
  }),
}));
vi.mock("./HoldingPriceHistory", () => ({ HoldingPriceHistory: () => null }));
vi.mock("./PortfolioHoldingLots", () => ({ PortfolioHoldingLots: () => null }));

afterEach(cleanup);

const holding = {
  allocation: 100,
  averageBuyPrice: 100,
  currency: "EUR",
  currentPrice: null,
  currentValue: null,
  financialAssetKey: 8,
  financialAssetName: "Example Fund",
  financialAssetSymbol: "EXF",
  financialAssetType: "Cash",
  quantity: 10,
  unrealizedGains: null,
  unrealizedGainsPercentage: null,
} as PortfolioHolding;

const trades = {
  data: {
    transactions: [
      {
        transactionKey: 1,
        transactionDate: "2025-01-10T00:00:00.000Z",
        financialAssetKey: {
          financialAssetKey: 8,
          name: "Example Fund",
          symbol: "EXF",
        },
        financialTransactionTypeKey: {
          financialTransactionTypeKey: 1,
          name: "BUY",
        },
      },
    ],
    total: 1,
    hasMore: false,
  },
  isError: false,
  isLoading: false,
  hasNextPage: false,
};

function renderModal(shown: PortfolioHolding = holding) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <PortfolioHoldingDetailsModal
        isOpen
        closeModal={() => {}}
        holding={shown}
        portfolioId="7"
      />
    </NextIntlClientProvider>,
  );
}

test("still lists the trades when the totals cannot be read", () => {
  queries.totals = { data: undefined, isError: true, isLoading: false };
  queries.transactions = trades;

  renderModal();

  assert.ok(screen.getByText("1 trades listed"));
  assert.ok(screen.getByText(enMessages["holding-totals-unavailable"]));
  assert.equal(
    screen.queryByText(enMessages["holding-activity-unavailable"]),
    null,
  );
});

test("keeps loaded trades and offers another attempt when the next page fails", () => {
  const fetchNextPage = vi.fn();
  queries.totals = {};
  queries.transactions = {
    ...trades,
    isError: true,
    isFetchNextPageError: true,
    hasNextPage: true,
    fetchNextPage,
  };
  renderModal();
  assert.ok(screen.getByText("1 trades listed"));
  fireEvent.click(
    screen.getByRole("button", { name: enMessages["try-again"] }),
  );
  assert.equal(fetchNextPage.mock.calls.length, 1);
});

test("shows the totals beside the trades once both are read", () => {
  queries.totals = {
    data: {
      completeness: {
        currencyCode: "EUR",
        isComplete: true,
        unconvertedTransactions: 0,
      },
      currencyCode: "EUR",
      dividendsReceived: 0,
      firstTransactionDate: "2025-01-10T00:00:00.000Z",
      lastTransactionDate: "2025-01-10T00:00:00.000Z",
      netInvested: 1000,
      totalBought: 1000,
      totalSold: 0,
      transactionCount: 1,
    },
    isError: false,
    isLoading: false,
  };
  queries.transactions = trades;

  renderModal();

  assert.ok(screen.getByText("1 trades listed"));
  assert.equal(screen.getAllByText("€1,000.00").length, 2);
});

test("filters a holding's activity on the server by asset ID, type and portfolio", async () => {
  queries.totals = { data: undefined, isError: true, isLoading: false };
  queries.transactions = trades;
  renderModal();
  assert.equal(queries.request.financialAssetKey, 8);
  await act(async () => queries.table.onTypeFilterChange?.(["SELL"]));
  assert.deepEqual(queries.request.types, ["SELL"]);
  await act(async () => queries.table.onPortfolioFilterChange?.(["7"]));
  assert.deepEqual(queries.request.portfolioIds, [7]);
});

test("says a savings certificate with no value can't be valued, not that it is on its way", () => {
  queries.totals = { data: undefined, isError: true, isLoading: false };
  queries.transactions = trades;

  const { container } = renderModal({
    ...holding,
    financialAssetSymbol: "CA-SERIE-C",
    financialAssetType: "Savings Certificate",
  });

  const text = container.textContent ?? "";
  assert.ok(text.includes(enMessages["portfolio-certificate-not-valued"]));
  assert.ok(!text.includes(enMessages["position-data-pending"]));
  assert.ok(!text.includes(enMessages["market-data-unavailable"]));
});

test("says a savings certificate of another series is waiting for its value", () => {
  queries.totals = { data: undefined, isError: true, isLoading: false };
  queries.transactions = trades;

  const { container } = renderModal({
    ...holding,
    financialAssetSymbol: "CA-SERIE-F",
    financialAssetType: "Savings Certificate",
  });

  const text = container.textContent ?? "";
  assert.ok(!text.includes(enMessages["portfolio-certificate-not-valued"]));
  assert.ok(text.includes(enMessages["position-data-pending"]));
});
