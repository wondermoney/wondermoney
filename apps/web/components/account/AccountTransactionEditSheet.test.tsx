// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import de from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import groups from "../../messages/en/expense-groups.json";
import rules from "../../messages/en/rules.json";
import transactions from "../../messages/en/transactions.json";
import es from "../../messages/es/common.json";
import fr from "../../messages/fr/common.json";
import it from "../../messages/it/common.json";
import pt from "../../messages/pt/common.json";
import { AccountTransactionEditSheet } from "./AccountTransactionEditSheet";

const state = vi.hoisted(() => ({ preview: vi.fn(), refetch: vi.fn(), edit: vi.fn(), fund: vi.fn(), close: vi.fn(), split: vi.fn(), tags: vi.fn(), previewError: vi.fn(), toast: vi.fn(), desktop: true }));
vi.mock("sonner", () => ({ toast: { error: state.toast } }));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => state.desktop }));
vi.mock("@/lib/api/account/useEditTransaction", () => ({
  default: () => ({ mutateAsync: state.edit }),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/api/tag/useTags", async (load) => ({ ...(await load<object>()), useSetTransactionTags: () => ({ mutateAsync: state.tags }) }));
vi.mock("@/lib/api/account/useTransactionSplits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/account/useTransactionSplits")>()),
  useSetTransactionSplits: () => ({ mutateAsync: state.split }),
}));
vi.mock("./TransactionActivity", () => ({ default: () => null }));
vi.mock("./TransactionAttachments", () => ({ TransactionAttachments: () => null }));
vi.mock("./TransactionReimbursementField", () => ({ TransactionReimbursementField: () => null }));
vi.mock("./TransactionSpentByField", () => ({ TransactionSpentByField: () => null }));
vi.mock("@/lib/api/account/useTransferPreview", () => ({
  useTransferPreview: (_id: number, account?: number) => ({
    data: account ? state.preview() : undefined,
    ...(account && state.previewError() ? { error: state.previewError(), isError: true } : {}),
    refetch: state.refetch,
  }),
}));
vi.mock("./TransactionTransferFields", () => ({
  TransactionTransferFields: ({ onDestinationChange, onTransferChange }: {
    onDestinationChange: (choice: { type: "account"; key: number }) => void;
    onTransferChange: (mark: boolean) => void;
  }) => (
    <><button type="button" onClick={() => onTransferChange(false)}>Not a transfer</button>
    <button type="button" onClick={() => {
      onTransferChange(true);
      onDestinationChange({ type: "account", key: 9 });
    }}>Savings pot</button></>
  ),
}));
vi.mock("@/components/expense-group/TransactionExpenseGroupField", () => ({ TransactionExpenseGroupField: () => null }));
vi.mock("@/components/CategorySelect", async (load) => ({ ...(await load<object>()), default: () => null, CategorySelect: () => null }));
vi.mock("@/components/tags/TagPicker", () => ({ TagPicker: ({ onChange }: { onChange: (keys: number[]) => void }) => <button type="button" onClick={() => onChange([5])}>Pick a tag</button> }));

afterEach(() => {
  cleanup();
  state.desktop = true;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  state.previewError.mockReset();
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

function renderEditor(opened = transaction, locale = "en") {
  const client = new QueryClient();
  const editor = (row: Transaction) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale={locale} messages={{ ...messages, ...groups, ...rules, ...transactions }}>
        <AccountTransactionEditSheet categories={[]} transaction={row} isOpen onFundGoal={state.fund} onOpenChange={state.close} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(editor(opened));
  return { change: (row: Transaction) => rerender(editor(row)) };
}

test("prefills the incoming amount and saves the edited value with the transfer", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "manual", amount: 82.1, currency: "EUR", differentCurrency: true });
  renderEditor(transaction, "pt-PT");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  const amount = screen.getByRole("textbox", { name: "Amount received (EUR)" });
  expect(amount).toHaveProperty("value", "82,1");
  await user.clear(amount);
  await user.type(amount, "1.500");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.edit).toHaveBeenCalledWith({
    transactionKey: 3, transactionType: "TRANSFER_OUT", transferDestination: { type: "account", key: 9 }, transferIncoming: { amount: 1500 },
  }));
});

test("saves amount and day in the same transfer request without overriding the rate", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "manual", amount: 82, currency: "EUR", differentCurrency: true });
  renderEditor({ ...transaction, dateEditable: true });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  const amount = screen.getByRole("textbox", { name: "Amount" });
  await user.clear(amount);
  await user.type(amount, "50");
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-07-10" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.edit.mock.calls).toEqual([[{
    transactionKey: 3, transactionType: "TRANSFER_OUT", transferDestination: { type: "account", key: 9 }, transferIncoming: {},
    updatedAmount: -50, transactionDate: "2026-07-10",
  }]]));
});

test.each([
  ["Keep", "keep"],
  ["Delete", "delete"],
] as const)("asks about the entry of the old destination, and %s adds the new one's in the same request", async (button, pairedEntry) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "USD", differentCurrency: false });
  state.edit.mockRejectedValueOnce(Object.assign(new Error("409"), { isAxiosError: true, response: { status: 409, data: { code: "transfer_decision_required" } } }));
  renderEditor({ ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" }, transferDestination: { type: "account", key: 8, name: "Emergency fund" } } as Transaction);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  expect(screen.getByRole("switch", { name: messages.transferEdit.addIncoming })).toHaveProperty("ariaChecked", "true");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(messages.transferEdit.pairTitle)).toBeTruthy();
  expect(screen.getByText(messages.transferEdit.pairDescription).textContent).toMatch(/count as income/);
  expect(state.edit).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: button }));
  const request = { transactionKey: 3, transferDestination: { type: "account", key: 9 }, transferIncoming: {} };
  await waitFor(() => expect(state.edit.mock.calls).toEqual([[request], [{ ...request, pairedEntry }]]));
});

test.each([["desktop", true], ["phone", false]] as const)("cancelling the question keeps the sheet open with everything typed, on %s", async (_name, desktop) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.desktop = desktop;
  state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "EUR", differentCurrency: true });
  state.edit.mockRejectedValueOnce(Object.assign(new Error("409"), { isAxiosError: true, response: { status: 409, data: { code: "transfer_decision_required" } } }));
  renderEditor({ ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" }, transferDestination: { type: "account", key: 8, name: "Emergency fund" } } as Transaction);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  const received = () => screen.getByRole("textbox", { name: "Amount received (EUR)" });
  await user.clear(received());
  await user.type(received(), "65.25");
  await user.clear(screen.getByLabelText("Notes"));
  await user.type(screen.getByLabelText("Notes"), "For the trip");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(state.close).not.toHaveBeenCalled();
  expect(state.edit).toHaveBeenCalledTimes(1);
  expect(received()).toHaveProperty("value", "65.25");
  expect(screen.getByLabelText("Notes")).toHaveProperty("value", "For the trip");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.edit).toHaveBeenNthCalledWith(2, expect.objectContaining({ transferDestination: { type: "account", key: 9 }, transferIncoming: { amount: 65.25 } })));
});

test("saves nothing when the question about the added entry is cancelled", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "unavailable" });
  state.edit.mockRejectedValueOnce(Object.assign(new Error("409"), { isAxiosError: true, response: { status: 409, data: { code: "transfer_decision_required" } } }));
  renderEditor({ ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" } });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  const question = await screen.findByRole("alertdialog");
  await user.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(state.edit).toHaveBeenCalledTimes(1);
  expect(state.close).not.toHaveBeenCalled();
});

describe("asks what becomes of a transfer's added entry when the payment's amount changes", () => {
  const sent = { ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" }, transferDestination: { type: "account", key: 8, name: "Emergency fund" } } as Transaction;
  const question = (details: Record<string, string>) => Object.assign(new Error("409"), {
    response: { status: 409, data: { code: "transfer_decision_required", details: { entryAmount: "41", entryCurrency: "USD", paymentAmount: "-50", paymentCurrency: "USD", question: "q1", ...details } } },
  });
  const save = async (user: ReturnType<typeof userEvent.setup>, row = sent, locale = "en") => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    renderEditor(row, locale);
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "50");
    await user.click(screen.getByRole("button", { name: "Save" }));
    return within(await screen.findByRole("alertdialog"));
  };
  const request = { transactionKey: 3, updatedAmount: -50 };
  const buttons = (dialog: Awaited<ReturnType<typeof save>>) => dialog.getAllByRole("button").map((button) => button.textContent);

  test.each([["Update", "update"], ["Keep", "keep"]])("%s answers that question", async (button, pairedEntry) => {
    state.edit.mockRejectedValueOnce(question({ answers: "update,keep", reason: "amount_differs" }));
    const user = userEvent.setup();
    const dialog = await save(user);
    expect(dialog.getByText("The incoming transaction is $41.00, but this payment will be $50.00.")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: button }));
    await waitFor(() => expect(state.edit.mock.calls).toEqual([[request], [{ ...request, pairedEntry, pairedEntryQuestion: "q1" }]]));
    await waitFor(() => expect(state.close).toHaveBeenCalledWith(false));
  });

  test("takes the amount received in another currency, in the reader's format", async () => {
    state.edit.mockRejectedValueOnce(question({ answers: "update,keep", entryCurrency: "EUR", reason: "currency", suggestedAmount: "33.7" }));
    const user = userEvent.setup();
    const dialog = await save(user, sent, "pt");
    const received = dialog.getByRole("textbox", { name: "Amount received (EUR)" });
    expect(received).toHaveProperty("value", "33,7");
    await user.clear(received);
    expect(dialog.getByRole("button", { name: "Update" })).toHaveProperty("disabled", true);
    await user.type(received, "33,25");
    await user.click(dialog.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(state.edit).toHaveBeenNthCalledWith(2, { ...request, pairedEntry: "update", pairedEntryAmount: 33.25, pairedEntryQuestion: "q1" }));
  });

  test.each([
    ["linked", messages.transferEdit.changed.linked],
    ["account_closed", messages.transferEdit.changed.closed],
    ["account_connected", messages.transferEdit.changed.connected],
    ["read_only", messages.transferEdit.changed.readOnly],
    ["a reason from a newer server", messages.transferEdit.changed.stays],
  ])("says why the entry stays, and saves or not: %s", async (reason, text) => {
    state.edit.mockRejectedValueOnce(question({ answers: "keep", reason }));
    const user = userEvent.setup();
    const dialog = await save(user);
    expect(dialog.getByText(text.replace("{entry}", "$41.00"))).toBeTruthy();
    expect(buttons(dialog)).toEqual(["Cancel", "Save"]);
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.edit).toHaveBeenNthCalledWith(2, { ...request, pairedEntry: "keep", pairedEntryQuestion: "q1" }));
  });

  test.each([["keep,delete", ["Cancel", "Keep", "Delete"]], ["keep", ["Cancel", "Save"]]])("offers %s when the pair ends", async (answers, expected) => {
    state.edit.mockRejectedValueOnce(question({ answers, paymentAmount: "0", reason: "transfer_ends" }));
    expect(buttons(await save(userEvent.setup()))).toEqual(expected);
  });

  test("asks again when something changed meanwhile, with the new question", async () => {
    state.edit.mockRejectedValueOnce(question({ answers: "update,keep", reason: "amount_differs" }));
    state.edit.mockRejectedValueOnce(question({ answers: "keep", entryAmount: "40", question: "q2", reason: "linked" }));
    const user = userEvent.setup();
    const first = await save(user);
    await user.click(first.getByRole("button", { name: "Update" }));
    expect(await screen.findByText(messages.transferEdit.changed.linked.replace("{entry}", "$40.00"))).toBeTruthy();
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.edit).toHaveBeenNthCalledWith(3, { ...request, pairedEntry: "keep", pairedEntryQuestion: "q2" }));
  });

  test("cancelling saves nothing, also of a date, a split or tags, and keeps what was typed", async () => {
    state.edit.mockRejectedValueOnce(question({ answers: "update,keep", reason: "amount_differs" }));
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    renderEditor({ ...sent, dateEditable: true } as Transaction);
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-07-10" } });
    await user.click(screen.getByRole("button", { name: "Pick a tag" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, transactionDate: "2026-07-10" }]]);
    expect(state.tags).not.toHaveBeenCalled();
    expect(state.close).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Date")).toHaveProperty("value", "2026-07-10");
  });
});

test("a bank destination explains matching and has no option to create an entry", async () => {
  state.preview.mockReturnValue({ kind: "bank" });
  renderEditor();
  await userEvent.click(screen.getByRole("button", { name: "Savings pot" }));
  expect(screen.getByText(messages.transferEdit.bankNote)).toBeTruthy();
  expect(screen.queryByText(messages.transferEdit.addIncoming)).toBeNull();
});

test("says before saving that a deposit there needs a look, and still marks the transfer", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "review" });
  renderEditor({ ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" } });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  expect(screen.getByText(messages.transferEdit.ambiguous).textContent).toMatch(/Income.*reimbursement.*yourself/);
  expect(screen.queryByText(messages.transferEdit.addIncoming)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, transferDestination: { type: "account", key: 9 } }));
});

test("looks at the destination again when a deposit there turns up while saving", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "USD", differentCurrency: false });
  state.edit.mockRejectedValueOnce(Object.assign(new Error("409"), { isAxiosError: true, response: { status: 409, data: { code: "transfer_match_review" } } }));
  renderEditor({ ...transaction, transactionTypeKey: { name: "TRANSFER_OUT" } });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.refetch).toHaveBeenCalled());
  expect(state.close).not.toHaveBeenCalled();
});

const refusal = (status: number, code: string, message: string) =>
  Object.assign(new Error(`${status}`), { isAxiosError: true, response: { status, data: { code, message } } });

describe.each([["en", messages], ["de", de], ["es", es], ["fr", fr], ["it", it], ["pt", pt]] as const)("a refused destination in %s", (_locale, locale) => {
  test.each([
    ["alreadyLinked", 409, "transfer_already_linked", "This transfer is already linked"],
    ["notManual", 400, "transfer_destination_not_manual", "Choose an open manual account"],
    ["notFound", 404, "transfer_destination_not_found", "Transfer destination not found"],
  ] as const)("says why (%s), and keeps what was typed", async (key, status, code, apiText) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "EUR", differentCurrency: true });
    state.edit.mockRejectedValueOnce(refusal(status, code, apiText));
    // Only the reason is in the other language, so the fields are found by their English names.
    const transferEdit = { ...messages.transferEdit, [key]: locale.transferEdit[key] };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={{ ...messages, ...rules, ...transactions, transferEdit }}>
          <AccountTransactionEditSheet categories={[]} transaction={transaction} isOpen onFundGoal={state.fund} onOpenChange={state.close} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    const received = screen.getByRole("textbox", { name: "Amount received (EUR)" });
    await user.clear(received);
    await user.type(received, "65.25");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(state.toast.mock.calls).toEqual([[locale.transferEdit[key], { duration: 9000 }]]));
    // The account is looked at again, and the form stays as it was.
    expect(state.refetch).toHaveBeenCalledOnce();
    expect(received).toHaveProperty("value", "65.25");
    expect(state.close).not.toHaveBeenCalled();
  });
});

test("keeps the general message for a refusal it does not know", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "USD", differentCurrency: false });
  state.edit.mockRejectedValueOnce(refusal(409, "a_code_from_a_newer_server", "A new reason"));
  renderEditor();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith(messages["toast-edit-transaction-error"], { duration: 9000 }));
  expect(state.close).not.toHaveBeenCalled();
});

test("says that a destination is gone when choosing it, and offers to try again for any other failure", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.previewError.mockReturnValue(refusal(404, "transfer_destination_not_found", "Transfer destination not found"));
  renderEditor();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  expect(screen.getByRole("alert").textContent).toBe(messages.transferEdit.notFound);
  expect(screen.queryByRole("button", { name: messages.transferEdit.previewError })).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);

  cleanup();
  state.previewError.mockReturnValue(refusal(500, "internal", "Internal Server Error"));
  renderEditor();
  await user.click(screen.getByRole("button", { name: "Savings pot" }));
  await user.click(screen.getByRole("button", { name: messages.transferEdit.previewError }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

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

test.each([
  { name: "an expense typed without its sign", row: transaction, typed: "45", sent: -45 },
  { name: "income typed with a minus", row: { ...transaction, settlementAmount: 100 }, typed: "-45", sent: 45 },
  {
    name: "an expense an earlier edit turned into income",
    row: { ...transaction, settlementAmount: 75, editedSettlementAmount: 75, uneditedSettlementAmount: -100 },
    typed: "-75",
    sent: -75,
  },
])("saves $name with the transaction's direction", async ({ row, typed, sent }) => {
  renderEditor(row);
  const user = userEvent.setup();
  const amount = screen.getByRole("textbox", { name: "Amount" });
  await user.clear(amount);
  await user.type(amount, typed);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: sent }),
  );
});

test("splits an expense whose new amount was typed without its sign", async () => {
  renderEditor();
  const user = userEvent.setup();
  const amount = screen.getByRole("textbox", { name: "Amount" });
  await user.clear(amount);
  await user.type(amount, "50");
  await user.click(screen.getByRole("button", { name: "Split" }));
  const line = (number: number) => screen.getByRole("textbox", { name: `Amount for line ${number}` });
  await user.clear(line(1));
  await user.type(line(1), "30");
  await user.type(line(2), "20");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(state.split).toHaveBeenCalledOnce());
  expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -50 });
  expect(state.split.mock.calls[0]?.[0].lines.map((entry: { amount: string }) => entry.amount)).toEqual(["-30", "-20"]);
});

test("saves a sum in the decimals of the transaction's currency, and splits that", async () => {
  const yen = { code: "JPY" as const };
  renderEditor({
    ...transaction,
    accountKey: { ...transaction.accountKey, currencyKey: yen },
    settlementCurrencyKey: yen,
  });
  const user = userEvent.setup();
  const amount = screen.getByRole<HTMLInputElement>("textbox", { name: "Amount" });
  await user.clear(amount);
  await user.type(amount, "200/3");
  expect(screen.getByText("= 67")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Split" }));
  expect(amount.value).toBe("67");
  const line = (number: number) => screen.getByRole<HTMLInputElement>("textbox", { name: `Amount for line ${number}` });
  await user.clear(line(1));
  await user.type(line(1), "100/3");
  await user.type(line(2), "34");
  expect(line(1).value).toBe("33");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(state.split).toHaveBeenCalledOnce());
  expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -67 });
  expect(state.split.mock.calls[0]?.[0].lines.map((entry: { amount: string }) => entry.amount)).toEqual(["-33", "-34"]);
});

test("saves a sum typed as what the account was charged in the account's decimals", async () => {
  renderEditor({
    ...transaction,
    accountKey: { ...transaction.accountKey, currencyKey: { code: "JPY" } },
    appuserSettlementAmount: null,
    fxStatus: "missing",
  });
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Amount charged in JPY" }), "100/3");
  expect(screen.getByText("= 33")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -33, settlementCurrency: "JPY" }),
  );
});

test("leaves an amount alone that was not typed over", async () => {
  renderEditor({ ...transaction, settlementAmount: 75, editedSettlementAmount: 75, uneditedSettlementAmount: -100 });
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "!");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.close).toHaveBeenCalledWith(false));
  expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, notes: "Old note!" }]]);
});

describe("the date of a transaction the bank sent", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-08-01T12:00:00Z"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const own = transactions.ownDate;
  const bankRow = { ...transaction, dateEditable: false, ownDateEditable: true, bankTransactionDate: null };
  const dateField = () => screen.getByLabelText<HTMLInputElement>("Date");
  const setDate = (value: string) => fireEvent.change(dateField(), { target: { value } });
  const save = () => userEvent.setup().click(screen.getByRole("button", { name: "Save" }));

  test("can be changed, and the bank's shows once it differs", async () => {
    renderEditor(bankRow);
    expect(dateField().value).toBe("2026-07-12");
    expect(screen.queryByText(/Bank’s date/)).toBeNull();

    setDate("2026-07-10");
    expect(screen.getByText("Bank’s date: Jul 12, 2026")).toBeTruthy();
    await save();

    await waitFor(() => expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, transactionDate: "2026-07-10" }]]));
    await waitFor(() => expect(state.close).toHaveBeenCalledWith(false));
  });

  test("goes back to the bank's", async () => {
    renderEditor({ ...bankRow, bankTransactionDate: "2026-07-20T00:00:00.000Z" });
    expect(dateField().value).toBe("2026-07-12");
    expect(screen.getByText("Bank’s date: Jul 20, 2026")).toBeTruthy();

    await userEvent.setup().click(screen.getByRole("button", { name: own["use-bank-date"] }));
    expect(dateField().value).toBe("2026-07-20");
    expect(document.activeElement).toBe(dateField());
    expect(screen.queryByRole("button", { name: own["use-bank-date"] })).toBeNull();
    await save();

    await waitFor(() => expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, transactionDate: null }]]));
  });

  test.each([
    ["2026-06-10", "Choose a date within 31 days of the bank’s date."],
    ["2026-08-13", "Choose a date within 31 days of the bank’s date."],
    ["2026-08-05", own.future],
  ])("refuses %s before sending it, and says why", async (day, reason) => {
    renderEditor(bankRow);
    setDate(day);
    await save();

    expect(await screen.findByText(reason)).toBeTruthy();
    expect(state.edit).not.toHaveBeenCalled();
  });

  test("still saves another change when the bank has moved further than a person may go", async () => {
    renderEditor({ ...bankRow, bankTransactionDate: "2026-05-01T00:00:00.000Z" });
    await userEvent.setup().type(screen.getByRole("textbox", { name: "Notes" }), "!");
    await save();
    await waitFor(() => expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, notes: "Old note!" }]]));
  });

  test("has no limits on an entry, and no field on a row imported from a file", () => {
    renderEditor({ ...transaction, dateEditable: true, ownDateEditable: false });
    setDate("2025-01-01");
    expect(screen.queryByText(/Bank’s date/)).toBeNull();
    cleanup();
    renderEditor({ ...transaction, dateEditable: false, ownDateEditable: false });
    expect(screen.queryByLabelText("Date")).toBeNull();
  });
});

describe("a refused edit", () => {
  const refused = transactions.transactionEditRefused;
  const refuse = async (answer: object | undefined, row = transaction) => {
    state.edit.mockRejectedValueOnce(answer ? { response: answer } : new Error("Network Error"));
    renderEditor(row);
    const user = userEvent.setup();
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "120");
    await user.click(screen.getByRole("button", { name: "Save" }));
  };
  const reason = async () => (await screen.findByRole("alert")).textContent;
  const loanCode = { status: 409, data: { code: "transaction_has_loan_repayment", message: "Adjust the loan repayment" } };
  const repays = { loanKey: 7, loanKeys: [7], loanName: "Car", principalAmount: 90, interestAmount: 5, feeAmount: 5, spendingAmount: 10 };

  test("names the most the amount can be, until the next try", async () => {
    await refuse({ status: 400, data: { code: "transaction_amount_above_original", message: "Amount cannot be greater", details: { currency: "USD", max: "100" } } });
    expect(await reason()).toBe("The amount can be $100.00 at most, the original amount.");
    expect(state.toast).not.toHaveBeenCalled();

    state.edit.mockResolvedValueOnce({ data: {} });
    await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  test("never rounds the most up to an amount that is refused again", async () => {
    await refuse({ status: 400, data: { code: "transaction_amount_above_original", details: { currency: "USD", max: "12.345" } } });
    expect(await reason()).toBe("The amount can be $12.34 at most, the original amount.");
  });

  test.each([
    [[7], "Open loan", "/loans/7", refused["loan-repayment"]],
    [[7, 7], "Open loan", "/loans/7", refused["loan-repayment"]],
    // The other one may be another member's, and the one that refused.
    [[7, 8], "Open loans", "/loans", refused["loan-repayment-several"]],
  ])("offers the loans %j the transaction pays", async (loanKeys, name, href, expected) => {
    await refuse(loanCode, { ...transaction, loanRepayment: { ...repays, loanKeys } });
    expect(await reason()).toContain(expected);
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  });

  test("offers no loan the reader cannot open", async () => {
    await refuse(loanCode, { ...transaction, loanRepayment: { ...repays, loanNameHidden: true } });
    expect(await reason()).toBe(refused["loan-repayment-other"]);
  });

  test.each([
    [409, "transaction_linked_in_own_currency", refused.linked],
    [400, "transaction_currency_mismatch", refused.changed],
    [404, "not_found", refused.changed],
    [400, "transaction_date_not_editable", refused.changed],
  ])("says why for %s %s, never in the server's words", async (status, code, expected) => {
    await refuse({ status, data: { code, message: "Server words" } });
    expect(await reason()).toBe(expected);
  });

  test("does not call the transaction gone when a tag is", async () => {
    state.tags.mockRejectedValueOnce({ response: { status: 404, data: { code: "not_found" } } });
    renderEditor();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Pick a tag" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toast.mock.calls.map(([message]) => message as string)).toEqual([messages["toast-edit-transaction-error"]]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test.each([
    ["with an amount, whichever of the two is", "120"],
    ["on its own", null],
  ])("does not call the transaction gone when a transfer's destination is, sent %s", async (_name, typed) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    state.preview.mockReturnValue({ kind: "unavailable" });
    state.edit.mockRejectedValueOnce({ response: { status: 404, data: { code: "not_found", message: "Transfer destination not found" } } });
    renderEditor();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    if (typed) {
      await user.clear(screen.getByRole("textbox", { name: "Amount" }));
      await user.type(screen.getByRole("textbox", { name: "Amount" }), typed);
    }
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toast.mock.calls.map(([message]) => message as string)).toEqual([messages["toast-edit-transaction-error"]]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("says why an amount sent with a transfer was refused, after the question about its entry", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    state.preview.mockReturnValue({ kind: "unavailable" });
    state.edit.mockRejectedValueOnce(Object.assign(new Error("409"), { response: { status: 409, data: { code: "transfer_decision_required" } } }));
    state.edit.mockRejectedValueOnce({ response: loanCode });
    renderEditor({ ...transaction, loanRepayment: repays });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    await user.clear(screen.getByRole("textbox", { name: "Amount" }));
    await user.type(screen.getByRole("textbox", { name: "Amount" }), "50");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Keep" }));
    expect(await reason()).toContain(refused["loan-repayment"]);
    expect(state.toast).not.toHaveBeenCalled();
  });

  test.each([
    ["transfer_matching_busy", messages.transferEdit.busy],
    ["transfer_match_review", messages.transferEdit.ambiguous],
    ["conflict", messages["toast-edit-transaction-error"]],
  ])("words a transfer refused with %s itself", async (code, message) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    state.preview.mockReturnValue({ kind: "manual", amount: 100, currency: "USD", differentCurrency: false });
    state.edit.mockRejectedValueOnce({ response: { status: 409, data: { code, message: "The server's words" } } });
    renderEditor();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toast.mock.calls.map(([text]) => text as string)).toEqual([message]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test.each([
    ["the network failed", undefined, messages["toast-edit-transaction-error"]],
    ["the reason is unknown", { status: 409, data: { code: "conflict", message: "Server words" } }, messages["toast-edit-transaction-error"]],
    ["the row was shared in a group", { status: 409, data: { code: "transaction_in_expense_group" } }, groups.expenseGroups.errors["transaction-in-group"]],
  ])("says so in a toast when %s", async (_case, answer, expected) => {
    await refuse(answer);
    await waitFor(() => expect(state.toast.mock.calls.map(([message]) => message as string)).toEqual([expected]));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

const fundButton = () => screen.getByRole("button", { name: messages.goals["fund-transaction-action"] });

test("offers goal funding for the saved amounts, in the main currency and the account's", async () => {
  renderEditor({ ...transaction, editedSettlementAmount: -80, appuserSettlementAmount: -72 });
  await userEvent.click(fundButton());

  expect(state.fund).toHaveBeenCalledWith({
    transactionKey: 3,
    amounts: [{ currencyCode: "EUR", maxAmount: 72 }, { currencyCode: "USD", maxAmount: 80 }],
  });
});

test("offers goal funding in the account's currency alone while the amount is not converted", async () => {
  renderEditor({ ...transaction, appuserSettlementAmount: null });
  await userEvent.click(fundButton());

  expect(state.fund).toHaveBeenCalledWith({ transactionKey: 3, amounts: [{ currencyCode: "USD", maxAmount: 100 }] });
});

test("withholds goal funding, and says why, from money in and from an expense with no amount in the account's currency", () => {
  renderEditor({ ...transaction, appuserSettlementAmount: 90, settlementAmount: 100 });
  expect(fundButton()).toHaveProperty("disabled", true);
  expect(screen.getByText(messages.goals["fund-transaction-disabled"])).toBeTruthy();
  cleanup();

  renderEditor({ ...transaction, accountKey: { ...transaction.accountKey, currencyKey: { code: "EUR" } }, appuserSettlementAmount: null, fxStatus: "missing" });
  expect(fundButton()).toHaveProperty("disabled", true);
  expect(screen.getByText(messages.goals["fund-transaction-no-amount"])).toBeTruthy();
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

const inEuros: Transaction = {
  ...transaction,
  accountKey: { ...transaction.accountKey, currencyKey: { code: "EUR" } },
};

test("asks what the account was charged for a purchase that is not converted", async () => {
  renderEditor({ ...inEuros, appuserSettlementAmount: null, fxStatus: "missing" });
  const user = userEvent.setup();
  expect(screen.queryByRole("textbox", { name: "Amount" })).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Amount charged in EUR" }), "91.20");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -91.2, settlementCurrency: "EUR" }),
  );
});

test("gives what was charged the direction a purchase had before an edit turned it into income", async () => {
  renderEditor({ ...inEuros, appuserSettlementAmount: null, editedSettlementAmount: 75, fxStatus: "missing", settlementAmount: 75, uneditedSettlementAmount: -100 });
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Amount charged in EUR" }), "91.20");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -91.2, settlementCurrency: "EUR" }),
  );
});

test("changes nothing about the amount while what was charged is blank", async () => {
  renderEditor({ ...inEuros, appuserSettlementAmount: null, fxStatus: "missing" });
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "!");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.close).toHaveBeenCalledWith(false));
  expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, notes: "Old note!" }]]);
});

test("saves an old purchase's amount and split together, the lines in the currency it was saved in", async () => {
  state.edit.mockResolvedValueOnce({ data: { transaction: { settlementAmount: -72, settlementCurrencyKey: { code: "EUR" } } } });
  renderEditor({
    ...inEuros,
    splits: [-60, -40].map((amount, index) => ({ splitKey: index + 1, amount, category: null, notes: null })),
  } as unknown as Transaction);
  const user = userEvent.setup();
  const retype = async (field: HTMLElement, value: string) => {
    await user.clear(field);
    await user.type(field, value);
  };
  await retype(screen.getByRole("textbox", { name: "Amount" }), "-80");
  const [first, second] = screen.getAllByDisplayValue(/^(60|40)/);
  await retype(first!, "50");
  await retype(second!, "30");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.split).toHaveBeenCalled());
  expect(state.edit).toHaveBeenCalledWith({ transactionKey: 3, updatedAmount: -80, settlementCurrency: "USD" });
  expect(state.split.mock.calls[0]![0].lines.map((line: { amount: string }) => line.amount)).toEqual(["-45", "-27"]);
});

describe("what a save sends", () => {
  const lost = () => Object.assign(new Error("Network Error"), { isAxiosError: true });
  const refused = () => Object.assign(new Error("400"), { isAxiosError: true, response: { status: 400, data: {} } });
  const row: Transaction = { ...transaction, dateEditable: true };
  const field = (name: string) => screen.getByRole("textbox", { name });
  const day = () => screen.getByLabelText<HTMLInputElement>("Date");
  const retype = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => {
    await user.clear(field(name));
    await user.type(field(name), text);
  };
  /** Saves, and waits until it can be saved again. */
  const save = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));
  };
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    state.edit.mockReset();
    state.tags.mockReset();
    state.split.mockReset();
  });

  test("leaves out what someone else changed meanwhile", async () => {
    const { change } = renderEditor(row);
    const user = userEvent.setup();
    await retype(user, "Notes", "For the trip");
    change({
      ...row,
      editedSettlementAmount: -75,
      splits: [
        { transactionSplitKey: 1, position: 0, amount: -50, category: null, notes: null },
        { transactionSplitKey: 2, position: 1, amount: -25, category: null, notes: null },
      ],
      tags: [{ tagKey: 8, name: "Trip", color: "#ef4444" }],
      transactionDate: "2026-07-10T00:00:00.000Z",
      transactionTypeKey: { name: "TRANSFER_OUT" },
      transferDestination: { type: "account", key: 8, name: "Emergency fund" },
    } as Transaction);
    await save(user);
    expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, notes: "For the trip" }]]);
    expect(state.tags).not.toHaveBeenCalled();
    expect(state.split).not.toHaveBeenCalled();
  });

  test.each([
    ["the connection drops", lost],
    ["the server fails", () => refusal(503, "", "Service Unavailable")],
  ])("is the same again when %s", async (_name, error) => {
    state.preview.mockReturnValue({ kind: "manual", amount: 82, currency: "EUR", differentCurrency: true });
    state.edit.mockRejectedValueOnce(error());
    renderEditor(row);
    const user = userEvent.setup();
    await retype(user, "Amount", "50");
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    fireEvent.change(day(), { target: { value: "2026-07-10" } });
    await save(user);
    await save(user);
    expect(state.edit).toHaveBeenCalledTimes(2);
    expect(state.edit.mock.calls[0]).toEqual([{
      transactionKey: 3, transactionType: "TRANSFER_OUT", transferDestination: { type: "account", key: 9 }, transferIncoming: {},
      updatedAmount: -50, transactionDate: "2026-07-10",
    }]);
    expect(state.edit.mock.calls[1]).toEqual(state.edit.mock.calls[0]);
  });

  test("puts back what an unanswered save may have changed", async () => {
    state.edit.mockRejectedValueOnce(lost());
    renderEditor(row);
    const user = userEvent.setup();
    const opened = day().value;
    await retype(user, "Amount", "50");
    fireEvent.change(day(), { target: { value: "2026-07-10" } });
    await save(user);
    await retype(user, "Amount", "-100");
    fireEvent.change(day(), { target: { value: opened } });
    await save(user);
    expect(state.edit).toHaveBeenLastCalledWith({ transactionKey: 3, updatedAmount: -100, transactionDate: opened });
  });

  test("takes the transfer back that an unanswered save may have made", async () => {
    state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "USD", differentCurrency: false });
    state.edit.mockRejectedValueOnce(lost());
    renderEditor(row);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    await save(user);
    await user.click(screen.getByRole("button", { name: "Not a transfer" }));
    await save(user);
    expect(state.edit).toHaveBeenLastCalledWith({ transactionKey: 3, transactionType: "PAYMENT" });
  });

  test("puts a note and the tags back after an unanswered save of them", async () => {
    state.tags.mockRejectedValueOnce(lost());
    renderEditor({ ...row, tags: [{ tagKey: 5, name: "Trip", color: "#ef4444" }, { tagKey: 6, name: "Food", color: "#ef4444" }] } as Transaction);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Pick a tag" }));
    await save(user);
    await save(user);
    expect(state.tags.mock.calls).toEqual([[{ transactionKey: 3, tagKeys: [5] }], [{ transactionKey: 3, tagKeys: [5] }]]);

    cleanup();
    state.edit.mockRejectedValueOnce(lost());
    renderEditor(row);
    await retype(user, "Notes", "For the trip");
    await save(user);
    await retype(user, "Notes", "Old note");
    await save(user);
    expect(state.edit.mock.calls.map(([request]) => request.notes)).toEqual(["For the trip", "Old note"]);
  });

  test("leaves out what was put back after a refusal", async () => {
    state.edit.mockRejectedValueOnce(refused());
    renderEditor(row);
    const user = userEvent.setup();
    await retype(user, "Amount", "50");
    fireEvent.change(day(), { target: { value: "2026-07-10" } });
    await save(user);
    await retype(user, "Amount", "-100");
    await save(user);
    expect(state.edit).toHaveBeenLastCalledWith({ transactionKey: 3, transactionDate: "2026-07-10" });
  });

  test("leaves out the part that was saved when a later one fails", async () => {
    state.preview.mockReturnValue({ kind: "manual", amount: 40, currency: "USD", differentCurrency: false });
    state.tags.mockRejectedValueOnce(refused());
    renderEditor(row);
    const user = userEvent.setup();
    await retype(user, "Amount", "50");
    await user.click(screen.getByRole("button", { name: "Savings pot" }));
    await user.click(screen.getByRole("button", { name: "Pick a tag" }));
    await save(user);
    await save(user);
    expect(state.edit).toHaveBeenCalledOnce();
    expect(state.tags).toHaveBeenCalledTimes(2);
  });

  test("saves the split after the amount it was typed for, in the currency that amount was saved in", async () => {
    state.edit.mockResolvedValueOnce({ data: { transaction: { settlementAmount: -90, settlementCurrencyKey: { code: "USD" } } } });
    state.split.mockRejectedValueOnce(lost());
    renderEditor({ ...transaction, settlementCurrencyKey: { code: "EUR" }, fxStatus: "missing" } as Transaction);
    const user = userEvent.setup();
    await user.type(field("Amount charged in USD"), "90");
    await user.click(screen.getByRole("button", { name: "Split" }));
    const line = (number: number) => field(`Amount for line ${number}`);
    await user.clear(line(1));
    await user.type(line(1), "60");
    await user.type(line(2), "40");
    await save(user);
    await save(user);
    expect(state.edit).toHaveBeenCalledOnce();
    expect(state.split).toHaveBeenCalledTimes(2);
    expect(state.split.mock.calls[0]?.[0].lines.map((entry: { amount: string }) => entry.amount)).toEqual(["-54", "-36"]);
    expect(state.split.mock.calls[1]).toEqual(state.split.mock.calls[0]);
  });

  test("shares a new split over the amount a new date gave the transaction", async () => {
    state.edit.mockResolvedValueOnce({ data: { transaction: { settlementAmount: -90, settlementCurrencyKey: { code: "USD" } } } });
    renderEditor(row);
    const user = userEvent.setup();
    fireEvent.change(day(), { target: { value: "2026-07-10" } });
    await user.click(screen.getByRole("button", { name: "Split" }));
    await retype(user, "Amount for line 1", "60");
    await user.type(field("Amount for line 2"), "40");
    await save(user);
    expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, transactionDate: "2026-07-10" }]]);
    expect(state.split.mock.calls[0]?.[0].lines.map((entry: { amount: string }) => entry.amount)).toEqual(["-54", "-36"]);
  });

  test("marks a transfer again that an earlier save ended", async () => {
    const payment = { settlementAmount: 0, settlementCurrencyKey: { code: "USD" }, transactionTypeKey: { name: "PAYMENT" } };
    state.edit.mockResolvedValueOnce({ data: { transaction: payment } });
    state.tags.mockRejectedValueOnce(refused()).mockRejectedValueOnce(refused());
    renderEditor({ ...row, transactionTypeKey: { name: "TRANSFER_OUT" }, transferDestination: { type: "goal", key: 8, name: "Trip" } } as Transaction);
    const user = userEvent.setup();
    await retype(user, "Amount", "0");
    await user.click(screen.getByRole("button", { name: "Pick a tag" }));
    await save(user);
    // Nothing is a transfer of no money, so there is nothing to mark yet.
    await save(user);
    expect(state.edit.mock.calls).toEqual([[{ transactionKey: 3, updatedAmount: 0 }]]);
    await retype(user, "Amount", "-100");
    await save(user);
    expect(state.edit).toHaveBeenLastCalledWith({
      transactionKey: 3, updatedAmount: -100, transactionType: "TRANSFER_OUT", transferDestination: { type: "goal", key: 8 },
    });
  });

  test("offers to cancel a new split only until a save may have made it", async () => {
    state.split.mockRejectedValueOnce(refused()).mockRejectedValueOnce(lost());
    renderEditor(row);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Split" }));
    await retype(user, "Amount for line 1", "60");
    await user.type(field("Amount for line 2"), "40");
    const cancel = () => screen.queryByRole("button", { name: "Cancel split" });
    await save(user);
    expect(cancel()).not.toBeNull();
    await save(user);
    expect(cancel()).toBeNull();
  });
});
