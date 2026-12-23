// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioTransactionEditModal from "./PortfolioTransactionEditModal";

const mutateAsync = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    isLoading: false,
    data: {
      financialTransactionTypes: [
        { financialTransactionTypeKey: 1, name: "BUY" },
        { financialTransactionTypeKey: 2, name: "SELL" },
        { financialTransactionTypeKey: 3, name: "DIVIDEND" },
        { financialTransactionTypeKey: 4, name: "DEPOSIT" },
        { financialTransactionTypeKey: 5, name: "WITHDRAWAL" },
        { financialTransactionTypeKey: 6, name: "OFFER" },
      ],
      brokers: [],
      currencies: [{ currencyKey: 151, code: "EUR", description: "Euro" }],
    },
  }),
}));
vi.mock("@/lib/api/portfolio/useUpdatePortfolioTransaction", () => ({
  default: () => ({ mutateAsync }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));
vi.mock("next/image", () => ({ default: () => null }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  mutateAsync.mockReset();
});

const typeLabel = (name: string) =>
  String(
    messages[`financial-transaction-type-${name}` as keyof typeof messages],
  );

function renderEditor(data: Partial<React.ComponentProps<typeof PortfolioTransactionEditModal>["data"]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioTransactionEditModal
          isOpen
          closeModal={() => {}}
          data={{
            portfolioId: 5,
            transactionId: 41,
            ticker: "AAPL",
            quantity: "2",
            unitPrice: "100",
            transactionDate: "2026-07-17T00:00:00.000Z",
            financialTransactionTypeId: 1,
            settlementCurrencyId: 151,
            ...data,
          }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** Opens the row's type select and returns the names of the types it offers. */
async function offeredTypes(financialTransactionTypeId: number) {
  const user = userEvent.setup();
  renderEditor({ financialTransactionTypeId });
  const current = ["BUY", "SELL", "DIVIDEND"][financialTransactionTypeId - 1]!;
  const trigger = screen
    .getAllByRole("combobox")
    .find((element) => element.textContent === typeLabel(current));
  assert.ok(trigger, `no type select showing ${current}`);
  await user.click(trigger);

  const options = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  return ["BUY", "SELL", "DIVIDEND", "DEPOSIT", "WITHDRAWAL", "OFFER"].filter(
    (name) => options.includes(typeLabel(name)),
  );
}

test("a buy can be switched to a sell, and to nothing else", async () => {
  assert.deepEqual(await offeredTypes(1), ["BUY", "SELL"]);
});

test("a sell can be switched to a buy, and to nothing else", async () => {
  assert.deepEqual(await offeredTypes(2), ["BUY", "SELL"]);
});

test("a dividend offers no trade types", async () => {
  assert.deepEqual(await offeredTypes(3), ["DIVIDEND"]);
});

test("requires a currency when adding an original price to an existing trade", async () => {
  renderEditor();
  const user = userEvent.setup();
  await user.click(screen.getByRole("switch", { name: messages["add-original-currency-and-amount"] }));
  const price = document.querySelector<HTMLInputElement>('input[name="originalUnitPrice"]');
  assert.ok(price);
  await user.type(price, "85");
  assert.equal(price.value, "85");
  await user.click(screen.getByRole("button", { name: messages.save }));

  assert.ok(await screen.findByText(messages["invalid-currency"]));
  assert.equal(mutateAsync.mock.calls.length, 0);
});

test("keeps a saved fee rebate when editing only the trade notes", async () => {
  mutateAsync.mockResolvedValue(undefined);
  renderEditor({ feeAmount: "-2.50", feeCurrencyId: 151 });
  const user = userEvent.setup();
  assert.equal(screen.getByRole("switch", { name: messages["add-fees"] }).getAttribute("aria-checked"), "true");
  await user.type(screen.getByRole("textbox", { name: messages.notes }), "Fee credited by broker");
  await user.click(screen.getByRole("button", { name: messages.save }));

  assert.equal(mutateAsync.mock.calls.length, 1);
  assert.equal(mutateAsync.mock.calls[0]?.[0].body.feeAmount, -2.5);
  assert.equal(mutateAsync.mock.calls[0]?.[0].body.feeCurrencyId, "151");
});

test("a blank enabled fee needs an amount, and switching fees off clears the saved pair", async () => {
  mutateAsync.mockResolvedValue(undefined);
  renderEditor({ feeAmount: "2.50", feeCurrencyId: 151 });
  const user = userEvent.setup();
  const fee = document.querySelector<HTMLInputElement>('input[name="feeAmount"]');
  assert.ok(fee);
  await user.clear(fee);
  await user.click(screen.getByRole("button", { name: messages.save }));
  assert.equal(mutateAsync.mock.calls.length, 0);
  assert.ok(await screen.findByText(messages["invalid-amount"]));

  await user.click(screen.getByRole("switch", { name: messages["add-fees"] }));
  await user.click(screen.getByRole("button", { name: messages.save }));
  assert.equal(mutateAsync.mock.calls.length, 1);
  const { body } = mutateAsync.mock.calls[0][0];
  assert.equal(body.feeAmount, null);
  assert.equal(body.feeCurrencyId, null);
});
