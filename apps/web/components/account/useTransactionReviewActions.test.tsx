// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  inScreenOrder,
  RETYPED_SCREENS,
  screensRefetchedBy,
  TRANSACTION_SCREENS,
} from "@/lib/query/refetch-test-utils";

import enCategories from "../../messages/en/categories.json";
import enCommon from "../../messages/en/common.json";
import enRules from "../../messages/en/rules.json";
import enTransactions from "../../messages/en/transactions.json";
import { useTransactionReviewActions } from "./useTransactionReviewActions";

const state = vi.hoisted(() => ({
  edit: vi.fn(),
  complete: vi.fn(),
  weeklySaved: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/home/ReturnVisitProvider", () => ({
  useReturnVisit: () => ({ visit: { beginWeeklySave: () => state.weeklySaved, complete: state.complete } }),
}));
vi.mock("@/lib/api/account/useEditTransactions", () => ({
  default: () => ({ mutateAsync: state.edit }),
}));
vi.mock("sonner", () => ({ toast: state.toast }));

afterEach(() => {
  state.edit.mockReset();
  state.complete.mockReset();
  state.weeklySaved.mockReset();
  state.toast.mockReset();
  state.toast.success.mockReset();
});

const wrapperFor = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <NextIntlClientProvider
          locale="en"
          messages={{
            ...enCommon,
            ...enCategories,
            ...enRules,
            ...enTransactions,
          }}
          timeZone="UTC"
        >
          {children}
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{
          ...enCommon,
          ...enCategories,
          ...enRules,
          ...enTransactions,
        }}
        timeZone="UTC"
      >
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const rows = [11, 12].map(
  (transactionKey) => ({ transactionKey }) as unknown as Transaction,
);

test("only successful reviews complete a return offer", async () => {
  const { result } = renderHook(() => useTransactionReviewActions(), { wrapper });
  state.edit.mockRejectedValueOnce(new Error("offline"));
  await act(() => result.current.approveTransactions(rows));
  assert.equal(state.complete.mock.calls.length, 0);
  assert.equal(state.weeklySaved.mock.calls.length, 0);
  state.edit.mockResolvedValueOnce({});
  await act(() => result.current.approveTransactions(rows));
  assert.equal(state.complete.mock.calls.length, 1);
  assert.equal(state.weeklySaved.mock.calls.length, 1);
});

test("categorizing from the review inbox offers the rule the update suggests", async () => {
  state.edit.mockResolvedValue({
    data: {
      ruleSuggestion: {
        category: { categoryKey: 5, name: "Family" },
        fingerprint: "b".repeat(64),
        kind: "merchant",
        matchCount: 4,
        rule: {
          name: "Lidl",
          match: "all",
          stopProcessing: false,
          conditions: [
            { field: "merchant", operator: "equals", value: "Lidl" },
          ],
          actions: [{ type: "set_category", categoryId: 5 }],
        },
        windowDays: 90,
      },
    },
  });
  const { result } = renderHook(() => useTransactionReviewActions(), {
    wrapper,
  });

  await act(() => result.current.categorizeTransactions(rows, "5"));

  assert.equal(state.toast.success.mock.calls.length, 1);
  assert.equal(state.toast.mock.calls.length, 1);
  assert.match(String(state.toast.mock.calls[0]?.[0]), /Family/);
});

test("categorizing without a suggestion only confirms the change", async () => {
  state.edit.mockResolvedValue({ data: { ruleSuggestion: null } });
  const { result } = renderHook(() => useTransactionReviewActions(), {
    wrapper,
  });

  await act(() => result.current.categorizeTransactions(rows, "5"));

  assert.equal(state.toast.success.mock.calls.length, 1);
  assert.equal(state.toast.mock.calls.length, 0);
});

test("categorizing from the review inbox refreshes the totals, reports, budgets, bills and groups", async () => {
  state.edit.mockResolvedValue({ data: { ruleSuggestion: null } });

  const { refetched, twice } = await screensRefetchedBy(async (client) => {
    const { result } = renderHook(() => useTransactionReviewActions(), {
      wrapper: wrapperFor(client),
    });
    await act(() => result.current.categorizeTransactions(rows, "5"));
  });

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(RETYPED_SCREENS));
});

test("approving from the review inbox refreshes the lists and the review count, not the budgets", async () => {
  state.edit.mockResolvedValue({ data: {} });

  const { refetched } = await screensRefetchedBy(async (client) => {
    const { result } = renderHook(() => useTransactionReviewActions(), {
      wrapper: wrapperFor(client),
    });
    await act(() => result.current.approveTransactions(rows));
  });

  assert.deepEqual(refetched, inScreenOrder(TRANSACTION_SCREENS));
});
