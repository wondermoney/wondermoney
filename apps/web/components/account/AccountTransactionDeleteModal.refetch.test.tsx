// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  HIDDEN_SCREENS,
  inScreenOrder,
  MOVED_SCREENS,
  screensRefetchedBy,
} from "@/lib/query/refetch-test-utils";

import enCommon from "../../messages/en/common.json";
import enTransactions from "../../messages/en/transactions.json";
import AccountTransactionDeleteModal from "./AccountTransactionDeleteModal";

// The real hooks, with only the HTTP client faked: the modal and the hooks together must
// refresh each screen exactly once (a refresh added back in the modal fetches twice).
const apiMock = vi.hoisted(() => ({ delete: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** What was refetched after pressing `button` in the modal of transaction 31. */
async function refetchedByPressing(button: string, bankSynced: boolean) {
  const user = userEvent.setup();
  const closeModal = vi.fn();
  const transaction = {
    transactionKey: 31,
    hidden: false,
    bankSynced,
  } as unknown as Transaction;
  return screensRefetchedBy(async (client) => {
    render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider
          locale="en"
          messages={{ ...enCommon, ...enTransactions }}
          timeZone="UTC"
        >
          <AccountTransactionDeleteModal
            isOpen
            closeModal={closeModal}
            transaction={transaction}
          />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: button }));
    await waitFor(() => assert.equal(closeModal.mock.calls.length, 1));
  });
}

test("deleting from the modal refreshes the accounts, the loans, the groups and every list, total, report, budget and forecast, once each", async () => {
  apiMock.delete.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await refetchedByPressing(
    "Delete 1 transaction",
    false,
  );

  assert.equal(apiMock.delete.mock.calls[0]?.[0], "/v1/account/transaction/31");
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(MOVED_SCREENS));
});

test("hiding a bank row from the modal refreshes the available balance, not the goals, bills or loans", async () => {
  apiMock.patch.mockResolvedValue({ data: {} });

  const { refetched, twice } = await refetchedByPressing(
    "Hide it instead",
    true,
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(HIDDEN_SCREENS));
});
