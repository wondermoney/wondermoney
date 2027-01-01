// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import useCreateOfflineAccount from "@/lib/api/account/useCreateOfflineAccount";
import useCreateTransaction from "@/lib/api/account/useCreateTransaction";
import useAddBudgetIncomes from "@/lib/api/budget/useAddBudgetIncomes";
import useCreateBudget from "@/lib/api/budget/useCreateBudget";
import useCreateCategory from "@/lib/api/category/useCreateCategory";
import { isSaveUnconfirmedError } from "@/lib/api/errors";
import { expenseGroupKeys } from "@/lib/api/expense-group/keys";
import {
  useAddExpenseGroupMember,
  useCreateExpenseGroup,
  useRecordSettlement,
} from "@/lib/api/expense-group/useExpenseGroups";
import { goalActivityQueryKey, goalQueryKey } from "@/lib/api/goals/keys";
import useAssignGoalMoney from "@/lib/api/goals/useAssignGoalMoney";
import useCreateGoal from "@/lib/api/goals/useCreateGoal";
import useFundGoalTransaction from "@/lib/api/goals/useFundGoalTransaction";
import useMoveGoalMoneyOut from "@/lib/api/goals/useMoveGoalMoneyOut";
import { useCreateInstallmentPlan } from "@/lib/api/installment-plans/useInstallmentPlanMutations";
import { loanKeys } from "@/lib/api/loan/keys";
import useCreateLoan from "@/lib/api/loan/useCreateLoan";
import {
  useLoanAdjustmentMutations,
  useLoanRateMutations,
} from "@/lib/api/loan/useLoanHistory";
import { useCreateCryptoWallet } from "@/lib/api/manual-asset/useCryptoWalletMutations";
import {
  useCreateManualAsset,
  useImportManualAssets,
} from "@/lib/api/manual-asset/useManualAssetMutations";
import useCreatePortfolio from "@/lib/api/portfolio/useCreatePortfolio";
import useCreatePortfolioTransaction from "@/lib/api/portfolio/useCreatePortfolioTransaction";
import { useCreateRule } from "@/lib/api/rule/useRules";

const { api } = vi.hoisted(() => ({
  api: { delete: vi.fn(), get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));
vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Every request that adds something again when it is sent again, and a query that shows it. */
const ADDITIVE: [string, () => unknown, QueryKey][] = [
  [
    "a transaction",
    () => useCreateTransaction(),
    ["accounts-transactions", {}],
  ],
  ["an account", () => useCreateOfflineAccount(), ["accounts"]],
  ["a loan", () => useCreateLoan(), loanKeys.all],
  [
    "a loan's adjustment",
    () => useLoanAdjustmentMutations(7).create,
    loanKeys.adjustments(7),
  ],
  [
    "a loan's rate",
    () => useLoanRateMutations(7).create,
    loanKeys.ratePeriods(7),
  ],
  ["a goal", () => useCreateGoal(), ["goals"]],
  ["money for a goal", () => useAssignGoalMoney(7), goalActivityQueryKey(7)],
  ["money out of a goal", () => useMoveGoalMoneyOut(7), goalQueryKey(7)],
  ["a payment from a goal", () => useFundGoalTransaction(7), goalQueryKey(7)],
  ["a budget", () => useCreateBudget(), ["budgets-full"]],
  [
    "a budget's income",
    () => useAddBudgetIncomes(),
    ["budget-template-year-month", 7, 12, 2026],
  ],
  ["a portfolio", () => useCreatePortfolio(), ["portfolios"]],
  [
    "a trade",
    () => useCreatePortfolioTransaction(),
    ["portfolio-transactions", {}],
  ],
  ["an asset", () => useCreateManualAsset(), ["manual-assets", {}]],
  ["a file of assets", () => useImportManualAssets(), ["manual-assets", {}]],
  ["a crypto wallet", () => useCreateCryptoWallet(), ["manual-assets", {}]],
  ["an expense group", () => useCreateExpenseGroup(), expenseGroupKeys.list()],
  [
    "a person in a group",
    () => useAddExpenseGroupMember(7),
    expenseGroupKeys.group(7),
  ],
  [
    "a settlement",
    () => useRecordSettlement(7),
    expenseGroupKeys.settlements(7),
  ],
  [
    "an installment plan",
    () => useCreateInstallmentPlan(),
    ["installment-plans", "list"],
  ],
  ["a rule", () => useCreateRule(), ["rules"]],
  ["a category", () => useCreateCategory(), ["categories", {}]],
];

test.each(ADDITIVE)(
  "%s whose answer is lost may be saved, is read again, and is sent again with its key",
  async (_name, useHook, listKey) => {
    const client = new QueryClient();
    client.setQueryData(listKey, {});
    api.post.mockRejectedValue(new Error("Network Error"));
    const { result } = renderHook(
      () =>
        useHook() as { mutateAsync: (variables: object) => Promise<unknown> },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );

    const save = () =>
      act(() => result.current.mutateAsync({}).catch((e: unknown) => e));
    const error = await save();
    assert.equal(api.post.mock.calls.length, 1);
    assert.ok(isSaveUnconfirmedError(error), String(error));
    assert.equal(client.getQueryState(listKey)?.isInvalidated, true);

    await save();
    const [first, second] = api.post.mock.calls;
    assert.match(first![2].headers["Idempotency-Key"], /^[\w-]{16,100}$/);
    assert.deepEqual(second, first);
  },
);
