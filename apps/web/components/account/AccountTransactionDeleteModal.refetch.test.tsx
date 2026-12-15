// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  ACCOUNT_SCREENS,
  inScreenOrder,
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

test("deleting from the modal refreshes the accounts and every list, total, report, budget and forecast, once each", async () => {
  const user = userEvent.setup();
  apiMock.delete.mockResolvedValue({ data: undefined });
  const closeModal = vi.fn();
  const transaction = {
    transactionKey: 31,
    hidden: false,
    bankSynced: false,
  } as unknown as Transaction;

  const { refetched, twice } = await screensRefetchedBy(async (client) => {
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
    await user.click(
      screen.getByRole("button", { name: "Delete 1 transaction" }),
    );
    await waitFor(() => assert.equal(closeModal.mock.calls.length, 1));
  });

  assert.equal(apiMock.delete.mock.calls[0]?.[0], "/v1/account/transaction/31");
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(ACCOUNT_SCREENS));
});
