// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { refetchesAfter } from "@/lib/query/refetch-test-utils";

import { invalidateAfterPortfolioTransaction } from "../portfolioInvalidation";
import useCreatePortfolioTransaction from "../useCreatePortfolioTransaction";
import useRefreshAfterHistoryBuild from "../useRefreshAfterHistoryBuild";
import useUpdatePortfolio from "../useUpdatePortfolio";

const apiMock = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** An open holding's totals, keyed as `useHoldingTotals` keys them (asset 8 in portfolio 7). */
const HOLDING_TOTALS = ["holding-totals", 8, 7];

async function totalsRefetches(action: Parameters<typeof refetchesAfter>[1]) {
  const fetches = await refetchesAfter([HOLDING_TOTALS], action);
  return fetches.get(JSON.stringify(HOLDING_TOTALS));
}

test("a holding's totals refresh once after an import", async () => {
  // The import modal refreshes through the manual-transaction helper.
  assert.equal(
    await totalsRefetches((client) => invalidateAfterPortfolioTransaction(client)),
    1,
  );
});

test("a holding's totals refresh once when the portfolio's history rebuild finishes", async () => {
  assert.equal(
    await totalsRefetches((client) => {
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const { rerender, unmount } = renderHook(
        ({ status }: { status?: string }) => useRefreshAfterHistoryBuild(status),
        { wrapper, initialProps: { status: "processing" as string | undefined } },
      );
      rerender({ status: "ready" });
      unmount();
    }),
    1,
  );
});

test("a holding's totals refresh when the portfolio is excluded from the combined views", async () => {
  apiMock.put.mockResolvedValue({ data: {} });

  assert.equal(
    await totalsRefetches((client) =>
      runMutation(client, useUpdatePortfolio, {
        portfolioId: 7,
        excluded: true,
      }),
    ),
    1,
  );
});

test("a holding's totals refresh after a manual trade", async () => {
  apiMock.post.mockResolvedValue({ data: {} });

  assert.equal(
    await totalsRefetches((client) =>
      runMutation(client, useCreatePortfolioTransaction, {
        portfolioId: "7",
        quantity: 1,
        unitPrice: 10,
        settlementCurrencyId: "EUR",
        financialTransactionTypeId: "1",
        transactionDate: new Date("2026-12-01"),
        assetSymbol: "VWCE",
      }),
    ),
    1,
  );
});
