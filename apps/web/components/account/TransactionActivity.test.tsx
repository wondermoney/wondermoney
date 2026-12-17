// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import TransactionActivity from "./TransactionActivity";

const refetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/account/useTransactionHistory", () => ({
  default: () => ({
    error: new Error("Offline"),
    isError: true,
    isLoading: false,
    refetch,
  }),
}));

afterEach(cleanup);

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
