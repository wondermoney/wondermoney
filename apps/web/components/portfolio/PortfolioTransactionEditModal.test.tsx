// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import api from "@/lib/api/api";

import messages from "../../messages/en/common.json";
import deMessages from "../../messages/de/common.json";
import esMessages from "../../messages/es/common.json";
import frMessages from "../../messages/fr/common.json";
import itMessages from "../../messages/it/common.json";
import ptMessages from "../../messages/pt/common.json";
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
      currencies: [
        { currencyKey: 151, code: "EUR", description: "Euro" },
        { currencyKey: 152, code: "USD", description: "US Dollar" },
      ],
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
  vi.restoreAllMocks();
});

const typeLabel = (name: string) =>
  String(
    messages[`financial-transaction-type-${name}` as keyof typeof messages],
  );

function renderEditor(data: Partial<React.ComponentProps<typeof PortfolioTransactionEditModal>["data"]> = {}, locale = "en", localeMessages: object = messages) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale={locale} messages={localeMessages as typeof messages}>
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

/** The day the date button shows. */
const dateButton = () =>
  screen
    .getAllByRole("button")
    .find((button) => /\b20\d\d\b/.test(button.textContent ?? ""))!;

/** Runs `body` with the device in `zone` and its clock at `now`. */
async function onDevice(zone: string, now: string, body: () => Promise<void>) {
  const systemZone = process.env.TZ;
  process.env.TZ = zone;
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  try {
    await body();
  } finally {
    vi.useRealTimers();
    if (systemZone === undefined) delete process.env.TZ;
    else process.env.TZ = systemZone;
  }
}

const sentBody = () =>
  (
    JSON.parse(JSON.stringify(mutateAsync.mock.calls[0]?.[0])) as {
      body: { transactionDate?: string };
    }
  ).body;

for (const [zone, stored, shown] of [
  ["America/Sao_Paulo", "2026-07-17T00:00:00.000Z", "Jul 17, 2026"],
  ["Pacific/Auckland", "2026-07-17T12:00:00.000Z", "Jul 17, 2026"],
  ["Europe/Madrid", "2026-07-16T22:00:00.000Z", "Jul 17, 2026"],
  ["Europe/Madrid", "2026-07-17T15:42:10.000Z", "Jul 17, 2026"],
] as const) {
  test(`opening and saving a trade stored at ${stored} in ${zone} does not move it`, () =>
    onDevice(zone, "2026-07-20T12:00:00Z", async () => {
      mutateAsync.mockResolvedValue(undefined);
      renderEditor({ transactionDate: stored });
      assert.equal(dateButton().textContent, shown);
      await userEvent.setup().click(screen.getByRole("button", { name: messages.save }));
      assert.equal(mutateAsync.mock.calls.length, 1);
      assert.ok(!Object.hasOwn(sentBody(), "transactionDate"));
    }));
}

for (const zone of ["Europe/Madrid", "America/Sao_Paulo", "Pacific/Auckland"]) {
  test(`moving a trade to another day in ${zone} sends that day at noon UTC`, () =>
    onDevice(zone, "2026-07-20T12:00:00Z", async () => {
      mutateAsync.mockResolvedValue(undefined);
      renderEditor();
      const user = userEvent.setup();
      await user.click(dateButton());
      await user.click(
        [...document.querySelectorAll<HTMLButtonElement>("td button")].find(
          (button) => button.textContent === "6",
        )!,
      );
      assert.equal(dateButton().textContent, "Jul 6, 2026");
      await user.click(screen.getByRole("button", { name: messages.save }));
      assert.equal(sentBody().transactionDate, "2026-07-06T12:00:00.000Z");
    }));
}

test("a trade without a date opens with none picked", () => {
  renderEditor({ transactionDate: null as unknown as string });
  assert.ok(screen.getByRole("button", { name: messages["pick-date"] }));
});

const redemption = {
  financialTransactionTypeId: 2,
  quantity: "-10000.00000000",
  ticker: "CA-SERIE-F",
  transactionDate: "2026-12-18T12:00:00.000Z",
  unitPrice: "1.00000000",
};
const receivedInput = () =>
  screen.getByLabelText<HTMLInputElement>("Amount received");
const estimateRedemptions = (estimatedAmount: number) =>
  vi
    .spyOn(api, "get")
    .mockResolvedValue({ data: { currencyCode: "EUR", estimatedAmount } });
const savedBody = async () => {
  await userEvent.setup().click(screen.getByRole("button", { name: messages.save }));
  assert.equal(mutateAsync.mock.calls.length, 1);
  return mutateAsync.mock.calls[0]?.[0].body as Record<string, unknown>;
};

test("a redemption opens on the amount received saved with it", async () => {
  estimateRedemptions(10344.6);
  renderEditor({ ...redemption, settlementAmount: "-10500.5000" });
  await screen.findByRole("button", {
    name: messages["portfolio-ca-amount-received-use-estimate"],
  });
  assert.equal(receivedInput().value, "10500.5");
  assert.equal((await savedBody()).amountReceived, 10500.5);
});

test("an older redemption, saved at its principal, stays so until an amount is given", async () => {
  estimateRedemptions(10344.6);
  renderEditor({ ...redemption, settlementAmount: "-10000.0000" });
  const useEstimate = await screen.findByRole("button", {
    name: messages["portfolio-ca-amount-received-use-estimate"],
  });
  assert.equal(receivedInput().value, "");
  assert.equal((await savedBody()).amountReceived, null);

  mutateAsync.mockClear();
  await userEvent.setup().click(useEstimate);
  assert.equal((await savedBody()).amountReceived, 10344.6);
});

test("a subscription has no amount received", async () => {
  renderEditor({ ...redemption, financialTransactionTypeId: 1, quantity: "10000", settlementAmount: "10000" });
  assert.equal(screen.queryByLabelText("Amount received"), null);
  assert.ok(!Object.hasOwn(await savedBody(), "amountReceived"));
});

test("a redemption kept in another currency turns to euros only with the amount received", async () => {
  estimateRedemptions(10344.6);
  renderEditor({ ...redemption, settlementAmount: "-10000", settlementCurrencyId: 152 });
  const useEstimate = await screen.findByRole("button", {
    name: messages["portfolio-ca-amount-received-use-estimate"],
  });
  assert.equal(Number((await savedBody()).settlementCurrencyId), 152);

  mutateAsync.mockClear();
  await userEvent.setup().click(useEstimate);
  assert.equal(Number((await savedBody()).settlementCurrencyId), 151);
});

for (const [locale, localeMessages, example] of [
  ["pt", ptMessages, "Ex.: comprado antes dos resultados"],
  ["es", esMessages, "Ej.: comprado antes de los resultados"],
  ["it", itMessages, "es. comprato prima dei risultati"],
  ["fr", frMessages, "ex. acheté juste avant les résultats"],
  ["de", deMessages, "z.\u00a0B. kurz vor den Quartalszahlen gekauft"],
] as const) {
  test(`the notes example is in ${locale}`, () => {
    renderEditor({}, locale, localeMessages);

    assert.equal(
      screen
        .getByRole("textbox", { name: localeMessages.notes })
        .getAttribute("placeholder"),
      example,
    );
  });
}
