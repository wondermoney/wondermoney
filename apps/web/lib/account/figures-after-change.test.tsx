// @vitest-environment jsdom
import assert from "node:assert/strict";

import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import useAccountForecast from "@/lib/api/account/useAccountForecast";
import useAccounts from "@/lib/api/account/useAccounts";
import useDeleteAccount from "@/lib/api/account/useDeleteAccount";
import {
  useDeleteTransaction,
  useDeleteTransactions,
} from "@/lib/api/account/useDeleteTransactions";
import { useEditTransactionCategory } from "@/lib/api/account/useEditTransaction";
import { invalidateTransactionReimbursements } from "@/lib/api/account/useTransactionReimbursements";
import { invalidateTransactionSplits } from "@/lib/api/account/useTransactionSplits";
import { useApplyAssistantProposal } from "@/lib/api/assistant/useDecideAssistantProposal";
import { useDecideExistingAccountOffer } from "@/lib/api/banking/useExistingAccountOffers";
import { useAnswerReconnectCardQuestion } from "@/lib/api/banking/useReconnectCardQuestions";
import {
  useExpenseGroupBalances,
  useExpenseGroups,
  useSettlementSuggestions,
} from "@/lib/api/expense-group/useExpenseGroups";
import useInsights from "@/lib/api/insights/useInsights";
import { useDeleteInstallmentPlan } from "@/lib/api/installment-plans/useInstallmentPlanMutations";
import useLoan from "@/lib/api/loan/useLoan";
import useLoanRepaymentCandidates from "@/lib/api/loan/useLoanRepaymentCandidates";
import useLoanRepayments from "@/lib/api/loan/useLoanRepayments";
import useLoans from "@/lib/api/loan/useLoans";
import useManualAssets from "@/lib/api/manual-asset/useManualAssets";
import useRecurringItems from "@/lib/api/recurring/useRecurringItems";
import useRecurringOccurrences from "@/lib/api/recurring/useRecurringOccurrences";
import useRecurringSummary from "@/lib/api/recurring/useRecurringSummary";
import { invalidateTags } from "@/lib/api/tag/useTags";
import { runMutation } from "@/lib/query/mutation-test-utils";
import { getQueryClient } from "@/lib/query/query-client";
import {
  invalidateAccounts,
  invalidateBudgets,
  invalidateCategories,
  invalidateHiddenTransactions,
  invalidateRuleRun,
  invalidateTransactions,
} from "@/lib/utils/queryInvalidation";

import { refreshAfterAccountEdit } from "./account-edit-refresh";
import { refreshAfterTransactionEdit } from "./transaction-edit-refresh";

/*
 * What a person finds on a screen they had open, left, and open again after a change: the app's own
 * query client (its stale time and refetch settings) and the hooks the screens use, with only the
 * HTTP client faked. A figure that is not read again stays as it was before the change.
 */
const api = vi.hoisted(() => ({
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: vi.fn() } }));

const SETTLEMENT = { fromMemberId: 1, toMemberId: 2 };
const FIGURES = {
  accounts: useAccounts,
  repaymentChoices: function useRepaymentChoices() {
    return useLoanRepaymentCandidates(5, {});
  },
  settlementChoices: function useSettlementChoices() {
    return useSettlementSuggestions(2, SETTLEMENT);
  },
  insights: useInsights,
  recurring: useRecurringItems,
  recurringSummary: useRecurringSummary,
  bills: function useBills() {
    return useRecurringOccurrences("2026-12-01", "2026-12-31");
  },
  forecast: useAccountForecast,
  groups: useExpenseGroups,
  groupBalances: function useBalances() {
    return useExpenseGroupBalances(2);
  },
  loans: useLoans,
  loan: function useLoan5() {
    return useLoan(5);
  },
  loanRepayments: function useRepayments() {
    return useLoanRepayments(5);
  },
  assets: useManualAssets,
};
type Figure = keyof typeof FIGURES;
const NAMES = Object.keys(FIGURES) as Figure[];

const RECURRING: Figure[] = [
  "recurring",
  "recurringSummary",
  "bills",
  "forecast",
];
const GROUPS: Figure[] = ["groups", "groupBalances"];
const LOANS: Figure[] = ["loans", "loan", "loanRepayments", "assets"];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  getQueryClient().clear();
});

/** Which figures are read again when their screen opens after `change`. */
async function readAgainAfter(
  change: (client: QueryClient) => unknown,
): Promise<Figure[]> {
  const client = getQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const open = async (figure: Figure) => {
    const before = api.get.mock.calls.length;
    const view = renderHook(
      (): { isSuccess: boolean } => (0, FIGURES[figure])(),
      { wrapper },
    );
    await waitFor(() => assert.ok(view.result.current.isSuccess));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    view.unmount();
    return api.get.mock.calls.length > before;
  };

  api.get.mockResolvedValue({ data: { accounts: [] } });
  for (const name of NAMES) assert.ok(await open(name), `${name} never loads`);
  for (const name of NAMES)
    assert.ok(!(await open(name)), `${name} is read again with no change`);

  await change(client);

  const again: Figure[] = [];
  for (const name of NAMES) if (await open(name)) again.push(name);
  return again;
}

const unsaved = {
  amount: false,
  transfer: false,
  split: false,
  tags: false,
  date: false,
};
const edit = (saved: Partial<typeof unsaved>) => (client: QueryClient) =>
  refreshAfterTransactionEdit(client, 31, { ...unsaved, ...saved });
const applyProposal = (kind: string) => (client: QueryClient) => {
  api.post.mockResolvedValue({ data: { proposal: { id: 4, kind } } });
  return runMutation(client, useApplyAssistantProposal, 4);
};

const CHOICES: Figure[] = ["repaymentChoices", "settlementChoices"];
const RETYPED: Figure[] = ["insights", ...RECURRING, ...GROUPS, ...CHOICES];
const MOVED: Figure[] = [...RETYPED, ...LOANS, "accounts"];
const SPLIT: Figure[] = ["insights", ...RECURRING, ...CHOICES];
/** The available balance leaves out a hidden pending row. */
const HIDDEN: Figure[] = ["insights", "accounts", ...CHOICES];

const CASES: [string, (client: QueryClient) => unknown, Figure[]][] = [
  [
    "a new category in a list",
    (client) => {
      api.patch.mockResolvedValue({ data: {} });
      return runMutation(client, useEditTransactionCategory, {
        transactionKey: 31,
        categoryKey: "4",
      });
    },
    RETYPED,
  ],
  [
    "an applied categorization",
    applyProposal("categorize_transactions"),
    RETYPED,
  ],
  ["an applied review", applyProposal("mark_transactions_reviewed"), []],
  ["an applied note", applyProposal("update_transaction_note"), []],
  ["marking a transfer", edit({ transfer: true }), RETYPED],
  ["a split", edit({ split: true }), SPLIT],
  [
    "a split in the row",
    (client) => invalidateTransactionSplits(client, 31),
    SPLIT,
  ],
  ["hiding a row", invalidateHiddenTransactions, HIDDEN],
  ["a rule run", invalidateRuleRun, [...RETYPED, "accounts", "loan", "loanRepayments"]],
  [
    "adding or importing",
    invalidateAccounts,
    ["insights", "accounts", ...RECURRING, ...CHOICES],
  ],
  [
    "using the household's account a bank link found",
    (client) => {
      api.post.mockResolvedValue({
        data: { accountKey: 7, choice: "use_existing" },
      });
      return runMutation(client, useDecideExistingAccountOffer, {
        offerId: 1,
        choice: "use_existing",
      });
    },
    ["insights", "accounts", ...RECURRING, ...CHOICES, ...GROUPS, "loanRepayments"],
  ],
  [
    "answering which card a reconnect found",
    (client) => {
      api.post.mockResolvedValue({
        data: { accountKey: 7, choice: "different" },
      });
      return runMutation(client, useAnswerReconnectCardQuestion, {
        questionId: 1,
        answer: { choice: "different" },
      });
    },
    ["insights", "accounts", ...RECURRING, ...CHOICES],
  ],
  [
    "a linked refund",
    (client) => invalidateTransactionReimbursements(client, [31, 32]),
    ["insights", ...CHOICES],
  ],
  ["a new amount", edit({ amount: true }), MOVED],
  ["a new date", edit({ date: true }), MOVED],
  ["new tags", edit({ tags: true }), []],
  ["renaming a tag", invalidateTags, []],
  ["marking as reviewed", invalidateTransactions, []],
  [
    "deleting one",
    (client) => {
      api.delete.mockResolvedValue({ data: {} });
      return runMutation(client, useDeleteTransaction, 31);
    },
    MOVED,
  ],
  [
    "deleting many",
    (client) => {
      api.delete.mockResolvedValue({ data: {} });
      return runMutation(client, useDeleteTransactions, {
        transactionIds: [31],
      });
    },
    MOVED,
  ],
  [
    "deleting an account",
    (client) => {
      api.delete.mockResolvedValue({ data: {} });
      return runMutation(client, useDeleteAccount, { accountKey: 7 });
    },
    MOVED,
  ],
  [
    "renaming a category or its counting as spending",
    invalidateCategories,
    ["insights", "recurring"],
  ],
  ["a budget edit", (client) => invalidateBudgets(client), ["insights"]],
  [
    "deleting an installment plan",
    (client) => {
      api.delete.mockResolvedValue({ data: {} });
      return runMutation(client, useDeleteInstallmentPlan, 3);
    },
    ["insights", "bills", "forecast"],
  ],
  [
    "making an account joint",
    (client) =>
      refreshAfterAccountEdit(client, 7, {
        account: true,
        cardCycle: false,
        joint: true,
        sharing: false,
        ownership: false,
      }),
    ["accounts"],
  ],
];

test.each(CASES)(
  "after %s, a screen opened again shows the figures it changed",
  async (_name, change, figures) => {
    const expected = NAMES.filter((name) => figures.includes(name));
    assert.deepEqual(await readAgainAfter(change), expected);
  },
);
