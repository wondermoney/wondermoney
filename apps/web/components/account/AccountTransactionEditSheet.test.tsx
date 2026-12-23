// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import messages from "../../messages/en/common.json";
import rules from "../../messages/en/rules.json";
import transactions from "../../messages/en/transactions.json";
import { AccountTransactionEditSheet } from "./AccountTransactionEditSheet";

const state = vi.hoisted(() => ({ edit: vi.fn(), fund: vi.fn(), close: vi.fn() }));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/lib/api/account/useEditTransaction", () => ({
  default: () => ({ mutateAsync: state.edit }),
}));
vi.mock("./TransactionActivity", () => ({ default: () => null }));
vi.mock("./TransactionAttachments", () => ({ TransactionAttachments: () => null }));
vi.mock("./TransactionReimbursementField", () => ({ TransactionReimbursementField: () => null }));
vi.mock("./TransactionSpentByField", () => ({ TransactionSpentByField: () => null }));
vi.mock("./TransactionTransferFields", () => ({ TransactionTransferFields: () => null }));
vi.mock("@/components/expense-group/TransactionExpenseGroupField", () => ({ TransactionExpenseGroupField: () => null }));
vi.mock("@/components/tags/TagPicker", () => ({ TagPicker: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const transaction: Transaction = {
  transactionKey: 3,
  transactionDate: "2026-07-12T00:00:00.000Z",
  accountKey: { accountKey: 7, accountName: "Daily account", currencyKey: { code: "USD" } },
  appuserCurrencyKey: { code: "EUR" },
  appuserCurrencyBalance: 90,
  appuserSettlementAmount: -90,
  appuserTransactionCategories: [],
  balance: 100,
  description: "Purchase",
  descriptionDirty: "CARD PURCHASE",
  hidden: false,
  notes: "Old note",
  reviewed: false,
  settlementAmount: -100,
  settlementCurrencyKey: { code: "USD" },
};

function renderEditor(row = transaction) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ ...messages, ...rules, ...transactions }}>
        <AccountTransactionEditSheet categories={[]} transaction={row} isOpen onFundGoal={state.fund} onOpenChange={state.close} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("saves the transaction note independently of the bank description", async () => {
  renderEditor();
  const user = userEvent.setup();
  const note = screen.getByRole("textbox", { name: "Notes" });
  expect(note).toHaveProperty("value", "Old note");
  await user.clear(note);
  await user.type(note, "Keep this receipt");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, notes: "Keep this receipt" }));
  await waitFor(() => expect(state.close).toHaveBeenCalledWith(false));
});

test("opens at the edited amount and can restore the original amount", async () => {
  renderEditor({ ...transaction, editedSettlementAmount: -75 });
  const user = userEvent.setup();
  const amount = screen.getByRole("textbox", { name: "Amount" });
  expect(amount).toHaveProperty("value", "-75");
  await user.clear(amount);
  await user.type(amount, "-100");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(state.edit).toHaveBeenCalledWith({
      transactionKey: 3,
      updatedAmount: -100,
    }),
  );
});

test("offers goal funding for the saved amount in the viewer's currency", async () => {
  renderEditor();
  await userEvent.click(screen.getByRole("button", { name: messages.goals["fund-transaction-action"] }));

  expect(state.fund).toHaveBeenCalledWith({ transactionKey: 3, currencyCode: "EUR", maxAmount: 90 });
});

test("withholds goal funding when the transaction has no amount in the viewer's currency", () => {
  renderEditor({ ...transaction, appuserSettlementAmount: null });
  expect(screen.getByRole("button", { name: messages.goals["fund-transaction-action"] })).toHaveProperty("disabled", true);
});

test("does not close the transaction editor while a save is in flight", async () => {
  let finish = () => {};
  state.edit.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  renderEditor();
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Notes" }), " updated");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.edit).toHaveBeenCalledOnce());
  await user.keyboard("{Escape}");
  const cancel = screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" });
  expect(cancel.disabled).toBe(true);
  await user.click(cancel);
  expect(state.close).not.toHaveBeenCalled();

  await act(async () => finish());
  expect(state.close.mock.calls).toEqual([[false]]);
});
