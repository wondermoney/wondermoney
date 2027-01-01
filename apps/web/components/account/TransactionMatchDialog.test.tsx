// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { MatchTransaction } from "@/lib/api/account/useTransactionMatch";
import type { Transaction } from "@/lib/api/account/useTransactions";

import enCommon from "../../messages/en/common.json";
import enTransactions from "../../messages/en/transactions.json";
import { TransactionMatchDialog } from "./TransactionMatchDialog";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

const copy = enTransactions.transactionMatch;

const bank = (
  transactionKey: number,
  overrides: Partial<MatchTransaction> = {},
): MatchTransaction => ({
  transactionKey,
  description: "CARD 1234 SHOP",
  merchantName: "Shop",
  pending: false,
  settlementAmount: -20,
  settlementCurrencyKey: { code: "EUR" },
  transactionDate: "2026-10-04T00:00:00.000Z",
  ...overrides,
});

const entry = {
  transactionKey: 7,
  description: "Dinner supplies",
  settlementAmount: -21,
  settlementCurrencyKey: { code: "EUR" },
  transactionDate: "2026-10-02T00:00:00.000Z",
  matchSuggestion: bank(8),
} as unknown as Transaction;

beforeEach(() => {
  apiMock.get.mockReset().mockResolvedValue({ data: { candidates: [] } });
  apiMock.post.mockReset().mockResolvedValue({ data: { transactionKey: 7 } });
  toastMock.success.mockReset();
  window.matchMedia = ((query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: true,
    media: query,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function open(mode: "choose" | "compare", transaction = entry) {
  const onClose = vi.fn();
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enTransactions }}
      timeZone="UTC"
    >
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TransactionMatchDialog
          transaction={transaction}
          mode={mode}
          onClose={onClose}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return onClose;
}

test("an entered transfer that has no text is named as one", () => {
  open("compare", { ...entry, description: "", transactionTypeKey: { name: "TRANSFER_OUT" } } as Transaction);
  assert.ok(screen.getByText("Outgoing transfer"));
});

test("shows both transactions and which date and amount stay, then matches them", async () => {
  const onClose = open("compare");

  const entered = screen.getByRole("region", { name: copy.entered });
  const fromBank = screen.getByRole("region", { name: copy.bank });
  assert.match(entered.textContent ?? "", /Dinner supplies.*Oct 2, 2026.*21\.00/);
  assert.match(fromBank.textContent ?? "", /Shop.*CARD 1234 SHOP.*Oct 4, 2026.*20\.00/);
  assert.match(
    screen.getByText(/You keep your entry/).textContent ?? "",
    /Oct 4, 2026.*20\.00/,
  );

  await userEvent.click(screen.getByRole("button", { name: copy.match }));

  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.deepEqual(apiMock.post.mock.calls, [
    ["/v1/account/transaction/7/match", { bankTransactionId: 8 }],
  ]);
});

test.each([
  ["the date typed, near the bank's", "2026-10-02T09:30:00.000Z", true, "Oct 2, 2026"],
  ["the bank's date, far from the one typed", "2026-08-02T00:00:00.000Z", true, "Oct 4, 2026"],
  ["the bank's date for an imported entry", "2026-10-02T00:00:00.000Z", false, "Oct 4, 2026"],
])("says the match keeps %s", (_case, transactionDate, dateEditable, stays) => {
  open("compare", { ...entry, dateEditable, ownDateEditable: false, transactionDate });

  assert.match(
    screen.getByText(/You keep your entry/).textContent ?? "",
    new RegExp(`dated ${stays}`),
  );
});

// The bank dated it 2 January and a person moved it to 5 December: 25 November is near only the latter.
const moved = {
  bankTransactionDate: "2027-01-02T00:00:00.000Z",
  transactionDate: "2026-12-05T00:00:00.000Z",
};
const typedNearMoved = {
  ...entry,
  dateEditable: true,
  ownDateEditable: false,
  transactionDate: "2026-11-25T00:00:00.000Z",
};
const keepsMovedDate = () =>
  assert.match(
    screen.getByText(/You keep your entry/).textContent ?? "",
    /dated Dec 5, 2026/,
  );

test("measures the typed date from the bank's own date, not from one a person chose for it", () => {
  open("compare", { ...typedNearMoved, matchSuggestion: bank(8, moved) });
  keepsMovedDate();
});

test("does the same for a transaction chosen by hand", async () => {
  apiMock.get.mockResolvedValue({ data: { candidates: [bank(9, moved)] } });
  open("choose", { ...typedNearMoved, matchSuggestion: null });
  await userEvent.click(await screen.findByRole("button", { name: /Shop/ }));
  keepsMovedDate();
});

test("keeps both without matching", async () => {
  const onClose = open("compare");
  await userEvent.click(screen.getByRole("button", { name: copy["keep-both"] }));
  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.deepEqual(apiMock.post.mock.calls, [
    ["/v1/account/transaction/7/match/dismiss", { bankTransactionId: 8 }],
  ]);
});

test("says what to unlink when the bank's transaction is linked, and stays open", async () => {
  apiMock.post.mockRejectedValue({
    isAxiosError: true,
    response: {
      status: 409,
      data: {
        code: "transaction_match_linked",
        details: { links: "loan_repayment,goal,transfer" },
      },
    },
  });
  const onClose = open("compare");
  await userEvent.click(screen.getByRole("button", { name: copy.match }));
  assert.match(
    (await screen.findByRole("alert")).textContent ?? "",
    /a loan repayment, a goal,? and another transfer/,
  );
  assert.equal(onClose.mock.calls.length, 0);
});

test("matches with a bank transaction chosen by hand, after comparing the two", async () => {
  apiMock.get.mockResolvedValue({
    data: {
      candidates: [
        bank(9, { merchantName: "Other shop", settlementAmount: -24 }),
      ],
    },
  });
  open("choose");
  await userEvent.click(await screen.findByRole("button", { name: /Other shop/ }));
  assert.equal(apiMock.post.mock.calls.length, 0);
  assert.ok(screen.getByRole("region", { name: copy.bank }));
  assert.equal(screen.queryByRole("button", { name: copy["keep-both"] }), null);
  await userEvent.click(screen.getByRole("button", { name: copy.match }));
  await waitFor(() =>
    assert.deepEqual(apiMock.post.mock.calls, [
      ["/v1/account/transaction/7/match", { bankTransactionId: 9 }],
    ]),
  );
});
