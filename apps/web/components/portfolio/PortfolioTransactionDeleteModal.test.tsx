// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioTransactionDeleteModal from "./PortfolioTransactionDeleteModal";

const api = vi.hoisted(() => ({ delete: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: api }));

afterEach(() => {
  cleanup();
  api.delete.mockReset();
});

test("the delete button keeps its name and is busy while the trade is deleted", async () => {
  let answer = () => {};
  api.delete.mockReturnValue(
    new Promise<object>((resolve) => {
      answer = () => resolve({ data: {} });
    }),
  );
  const onError = vi.fn();
  const closeModal = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} onError={onError}>
        <PortfolioTransactionDeleteModal
          isOpen
          closeModal={closeModal}
          portfolioId={7}
          transactionId={9}
          ticker="AAPL"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: messages.delete }));

  await waitFor(() =>
    assert.equal(
      screen
        .getByRole("button", { name: messages.delete })
        .getAttribute("aria-busy"),
      "true",
    ),
  );
  assert.deepEqual(onError.mock.calls, []);
  answer();
  await waitFor(() => assert.equal(closeModal.mock.calls.length, 1));
});
