// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import transactions from "../../messages/en/transactions.json";
import TransactionActivity from "./TransactionActivity";

const refetch = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({ data: undefined as undefined | { history: object[] } }));
vi.mock("@/lib/api/account/useTransactionHistory", () => ({
  default: () => ({
    data: state.data,
    error: state.data ? null : new Error("Offline"),
    isError: !state.data,
    isLoading: false,
    refetch,
  }),
}));

afterEach(() => {
  cleanup();
  state.data = undefined;
});

test("a failed history request offers a retry instead of showing an empty history", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TransactionActivity transactionId={11} />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByText(messages["transaction-activity-empty"])).toBeNull();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: messages["try-again"] }));

  expect(refetch).toHaveBeenCalledOnce();
});

const [typed, bank] = ["2026-10-02T00:00:00.000Z", "2026-10-04T00:00:00.000Z"];
test.each([
  ["names the typed date a match replaced", { transactionDate: { from: typed, to: bank } }, true],
  ["names the typed date an earlier match had, though the bank's was the same", { transactionDate: { from: typed, to: typed } }, true],
  ["says nothing of a typed date that stayed", { bankTransactionDate: { from: null, to: bank }, transactionDate: { from: typed, to: typed } }, false],
])("%s", (_case, changes, named) => {
  state.data = { history: [{ actorType: "user", changes, createdAt: "2026-10-05T10:00:00.000Z", eventType: "user_edit", source: "transaction-match", transactionAuditLogKey: 1 }] };
  render(
    <NextIntlClientProvider locale="en" messages={{ ...messages, ...transactions }}>
      <TransactionActivity transactionId={11} />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByText("You had entered Oct 2, 2026") !== null).toBe(named);
});
