// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import api from "@/lib/api/api";
import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";

import deMessages from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import frMessages from "../../messages/fr/common.json";
import itMessages from "../../messages/it/common.json";
import ptMessages from "../../messages/pt/common.json";
import PortfolioTransactionAddModal from "./PortfolioTransactionAddModal";

const mutateAsync = vi.fn(async (_payload: unknown) => ({}));

vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    isLoading: false,
    data: {
      financialTransactionTypes: [
        { financialTransactionTypeKey: 1, name: "BUY" },
        { financialTransactionTypeKey: 2, name: "SELL" },
        { financialTransactionTypeKey: 3, name: "DIVIDEND" },
      ],
      brokers: [
        { financialBrokerKey: 7, name: "degiro", displayName: "DEGIRO" },
      ],
      currencies: [{ currencyKey: 151, code: "EUR", description: "Euro" }],
    },
  }),
}));
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: () => ({
    isLoading: false,
    data: { portfolios: [{ portfolioKey: 5, name: "Main" }] },
  }),
}));
vi.mock("@/lib/api/portfolio/useCreatePortfolioTransaction", () => ({
  default: () => ({ mutateAsync }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("../ui/TickerAutoComplete", () => ({
  default: ({
    onTickerSelected,
  }: {
    onTickerSelected: (value: string, listing: object) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onTickerSelected("ABC.US", {
          currency: "USD",
          exchange: "US",
          name: "Abc Inc",
          symbol: "ABC.US",
        })
      }
    >
      Select ABC
    </button>
  ),
}));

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
  vi.restoreAllMocks();
  mutateAsync.mockClear();
});

test.each([true, false])(
  "portfolio handoff links and buttons respect file storage (%s)",
  (fileStorage) => {
    for (const [role, props] of [
      ["link", { importHref: "/en/portfolio/7/transactions" }],
      ["button", { onImportTransactions: vi.fn() }],
    ] as const) {
      const view = render(
        <QueryClientProvider
          client={queryClientWithInstance(instanceFeatures({ fileStorage }))}
        >
          <NextIntlClientProvider locale="en" messages={messages}>
            <PortfolioTransactionAddModal
              isOpen
              setOpen={() => {}}
              trigger={null}
              {...props}
            />
          </NextIntlClientProvider>
        </QueryClientProvider>,
      );
      assert.equal(
        Boolean(screen.queryByRole(role, { name: "Import transactions" })),
        fileStorage,
      );
      assert.ok(screen.getByRole("button", { name: "Add transaction" }));
      view.unmount();
    }
  },
);

function renderModal(locale = "en", localeMessages: object = messages) {
  render(
    <QueryClientProvider client={queryClientWithInstance()}>
      <NextIntlClientProvider locale={locale} messages={localeMessages as typeof messages}>
        <PortfolioTransactionAddModal isOpen setOpen={() => {}} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** Radix Select comboboxes in the dialog, found by the placeholder they show. */
function selectTrigger(placeholder: string) {
  const trigger = screen
    .getAllByRole("combobox")
    .find((element) => element.textContent?.includes(placeholder));
  assert.ok(trigger, `no select showing "${placeholder}"`);
  return trigger;
}

test("picking a transaction type and a broker shows them without a controlled-state warning", async () => {
  const user = userEvent.setup();
  const warn = vi.spyOn(console, "warn");
  const error = vi.spyOn(console, "error");
  renderModal();

  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-SELL"],
    }),
  );
  await user.click(selectTrigger(messages["broker-placeholder"]));
  await user.click(await screen.findByRole("option", { name: "DEGIRO" }));

  assert.ok(
    screen
      .getAllByRole("combobox")
      .some(
        (c) => c.textContent === messages["financial-transaction-type-SELL"],
      ),
  );
  assert.ok(
    screen
      .getAllByRole("combobox")
      .some((c) => c.textContent?.includes("DEGIRO")),
  );
  const switched = [...warn.mock.calls, ...error.mock.calls].filter((args) =>
    String(args[0]).match(/controlled/i),
  );
  assert.deepEqual(switched, []);
});

test("saving without a transaction type is refused with a field error", async () => {
  const user = userEvent.setup();
  renderModal();

  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );

  await waitFor(() => assert.ok(screen.getByText(messages["invalid-type"])));
  assert.equal(mutateAsync.mock.calls.length, 0);
});

test("saving an untouched trade names what is missing in the app's own words", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(screen.getByRole("button", { name: "Add transaction" }));
  assert.ok(await screen.findByText(messages["invalid-ticker"]));
  assert.ok(screen.getAllByText(messages["invalid-amount"]).length >= 2);
  assert.equal(screen.queryByText(/invalid input/i), null);
  assert.equal(mutateAsync.mock.calls.length, 0);
});

test("a ticker the server cannot look up is explained under the field", async () => {
  mutateAsync.mockImplementationOnce((async (
    _payload: unknown,
    callbacks: { onError: (error: unknown) => void },
  ) => {
    const error = Object.assign(new Error("501"), {
      response: { data: { code: "feature_disabled" }, status: 501 },
    });
    callbacks.onError(error);
    throw error;
  }) as unknown as typeof mutateAsync);
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(await screen.findByRole("option", { name: messages["financial-transaction-type-BUY"] }));
  await user.click(screen.getByRole("button", { name: "Select ABC" }));
  assert.ok(screen.getByText("Abc Inc · US · USD"));
  await user.type(screen.getByLabelText(/Quantity/), "10");
  await user.type(screen.getByLabelText(/Unit price/), "2");
  await user.click(screen.getByRole("button", { name: messages["add-transaction"] }));

  assert.ok(await screen.findByText(messages["ticker-unknown-without-market-data"]));
});

test("requires an asset selection before sending an otherwise complete trade", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(await screen.findByRole("option", { name: messages["financial-transaction-type-DIVIDEND"] }));
  await user.type(screen.getByLabelText(/Quantity/), "10");
  await user.type(screen.getByLabelText(/Dividend per share/), "0.25");
  await user.click(screen.getByRole("button", { name: messages["add-transaction"] }));

  assert.ok(await screen.findByText(messages["invalid-ticker"]));
  assert.equal(mutateAsync.mock.calls.length, 0);
});

test("requires a currency for an original price before recording the transaction", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-DIVIDEND"],
    }),
  );
  await user.click(screen.getByRole("button", { name: "Select ABC" }));
  await user.type(screen.getByLabelText(/Quantity/), "10");
  await user.type(screen.getByLabelText(/Dividend per share/), "0.25");
  const originalPrice = screen.getByRole("switch", {
    name: messages["add-original-currency-and-amount"],
  });
  await user.click(originalPrice);
  await user.type(screen.getByLabelText(/Original price/i), "0.20");
  const submit = screen.getByRole("button", {
    name: messages["add-transaction"],
  });
  await user.click(submit);

  assert.ok(await screen.findByText(messages["invalid-currency"]));
  assert.equal(mutateAsync.mock.calls.length, 0);

  await user.click(originalPrice);
  await user.click(submit);
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.ok(
    !Object.hasOwn(
      mutateAsync.mock.calls[0]?.[0] as object,
      "originalUnitPrice",
    ),
  );
});

test("records a dividend using the share count and dividend per share", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-DIVIDEND"],
    }),
  );
  await user.click(screen.getByRole("button", { name: "Select ABC" }));
  await user.type(screen.getByLabelText(/Quantity/), "10");
  await user.type(screen.getByLabelText(/Dividend per share/), "0.25");
  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );
  await waitFor(() =>
    assert.equal(
      mutateAsync.mock.calls.length,
      1,
      document.body.textContent ?? "",
    ),
  );
  const payload = mutateAsync.mock.calls[0]?.[0] as unknown as Record<
    string,
    unknown
  >;
  assert.equal(payload.financialTransactionTypeId, "3");
  assert.equal(payload.quantity, 10);
  assert.equal(payload.unitPrice, 0.25);
});

test("an enabled fee must have an amount before recording the transaction", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-DIVIDEND"],
    }),
  );
  await user.click(screen.getByRole("button", { name: "Select ABC" }));
  await user.type(screen.getByLabelText(/Quantity/), "10");
  await user.type(screen.getByLabelText(/Dividend per share/), "0.25");
  const fees = screen.getByRole("switch", { name: messages["add-fees"] });
  await user.click(fees);
  const submit = screen.getByRole("button", { name: messages["add-transaction"] });
  await user.click(submit);
  assert.ok(await screen.findByText(messages["invalid-amount"]));
  assert.equal(mutateAsync.mock.calls.length, 0);

  await user.click(fees);
  await user.click(submit);
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  const payload = mutateAsync.mock.calls[0][0];
  assert.ok(payload && typeof payload === "object");
  assert.ok(!Object.hasOwn(payload, "feeAmount"));
});

for (const [zone, now, picked, sent] of [
  ["Europe/Madrid", "2026-01-15T12:00:00Z", "1", "2026-01-01T12:00:00.000Z"],
  ["America/Sao_Paulo", "2026-01-15T12:00:00Z", "1", "2026-01-01T12:00:00.000Z"],
  // Just after midnight in Madrid: the form opens on today, still yesterday in UTC.
  ["Europe/Madrid", "2026-01-14T23:30:00Z", undefined, "2026-01-15T12:00:00.000Z"],
] as const) {
  test(`sends the ${picked ? "picked day" : "day the form opens on"} at noon UTC from ${zone} at ${now}`, async () => {
    const systemZone = process.env.TZ;
    process.env.TZ = zone;
    vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
    try {
      const user = userEvent.setup();
      renderModal();
      await user.click(selectTrigger(messages["transaction-type-placeholder"]));
      await user.click(
        await screen.findByRole("option", {
          name: messages["financial-transaction-type-SELL"],
        }),
      );
      await user.click(screen.getByRole("button", { name: "Select ABC" }));
      await user.type(screen.getByLabelText(/Quantity/), "10");
      await user.type(
        document.querySelector<HTMLInputElement>('input[name="unitPrice"]')!,
        "5",
      );
      if (picked) {
        await user.click(
          screen
            .getAllByRole("button")
            .find((button) => /2026/.test(button.textContent ?? ""))!,
        );
        await user.click(
          [...document.querySelectorAll<HTMLButtonElement>("td button")].find(
            (button) => button.textContent === picked,
          )!,
        );
      }
      await user.click(
        screen.getByRole("button", { name: messages["add-transaction"] }),
      );
      await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
      const body = JSON.parse(
        JSON.stringify(mutateAsync.mock.calls[0]?.[0]),
      ) as { transactionDate: string };
      assert.equal(body.transactionDate, sent);
    } finally {
      vi.useRealTimers();
      if (systemZone === undefined) delete process.env.TZ;
      else process.env.TZ = systemZone;
    }
  });
}

test("the certificate picker exposes every description and lets the keyboard reach the last series", async () => {
  const user = userEvent.setup();
  renderModal();
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-BUY"],
    }),
  );
  await user.click(
    screen.getByRole("tab", {
      name: messages["portfolio-ca-asset-kind-certificado-aforro"],
    }),
  );

  const trigger = selectTrigger(messages["portfolio-ca-series-label"]);
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  const options = await screen.findAllByRole("option");
  assert.equal(options.length, 6);
  for (const series of ["a", "b", "c", "d", "e", "f"] as const) {
    screen.getByRole("option", {
      name: messages[`portfolio-ca-series-${series}-description`],
    });
  }
  await user.keyboard("{End}");
  await waitFor(() => assert.ok(document.activeElement === options.at(-1)));
  await user.keyboard("{Enter}");
  await waitFor(() => assert.ok(document.activeElement === trigger));
  assert.equal(
    trigger.textContent,
    messages["portfolio-ca-series-f-description"],
  );
});

/** The API's answer for each principal asked about. */
function estimateRedemptions(estimates: Record<number, number | null>) {
  return vi.spyOn(api, "get").mockImplementation(async (_url, config) => ({
    data: {
      currencyCode: "EUR",
      estimatedAmount: estimates[(config?.params as { quantity: number }).quantity] ?? null,
    },
  }));
}

async function fillRedemption(user: ReturnType<typeof userEvent.setup>) {
  await user.click(selectTrigger(messages["transaction-type-placeholder"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["financial-transaction-type-SELL"],
    }),
  );
  await user.click(
    screen.getByRole("tab", {
      name: messages["portfolio-ca-asset-kind-certificado-aforro"],
    }),
  );
  await user.click(selectTrigger(messages["portfolio-ca-series-label"]));
  await user.click(
    await screen.findByRole("option", {
      name: messages["portfolio-ca-series-f-description"],
    }),
  );
}

const principalInput = () =>
  screen.getByLabelText<HTMLInputElement>(/Principal redeemed/);
const receivedInput = () =>
  screen.getByLabelText<HTMLInputElement>("Amount received");
const submitted = () => mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;

test("a certificate redemption is filled in with the estimate for its principal, and records it", async () => {
  const user = userEvent.setup();
  estimateRedemptions({ 4000: 4200.2, 10000: 10500.5 });
  renderModal();
  await fillRedemption(user);
  await user.type(principalInput(), "10000");
  await waitFor(() => assert.equal(receivedInput().value, "10500.5"));

  await user.clear(principalInput());
  await user.type(principalInput(), "4000");
  // The last principal's figure can't be saved with this one.
  assert.equal(receivedInput().value, "");
  assert.ok(
    screen.getByRole<HTMLButtonElement>("button", {
      name: messages["add-transaction"],
    }).disabled,
  );
  await waitFor(() => assert.equal(receivedInput().value, "4200.2"));

  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(submitted().quantity, 4000);
  assert.equal(submitted().unitPrice, 1);
  assert.equal(submitted().amountReceived, 4200.2);
});

test("an amount typed for a redemption stands when the estimate changes", async () => {
  const user = userEvent.setup();
  estimateRedemptions({ 1000: 1050, 10000: 10500.5 });
  renderModal();
  await fillRedemption(user);
  await user.type(principalInput(), "1000");
  await waitFor(() => assert.equal(receivedInput().value, "1050"));
  await user.clear(receivedInput());
  await user.type(receivedInput(), "10499.99");
  await user.type(principalInput(), "0");
  await user.click(
    await screen.findByRole("button", {
      name: messages["portfolio-ca-amount-received-use-estimate"],
    }),
  );
  assert.equal(receivedInput().value, "10500.5");
  await user.clear(receivedInput());
  await user.type(receivedInput(), "10499.99");
  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(submitted().amountReceived, 10499.99);
});

test("a redemption with no estimate can be recorded without an amount received", async () => {
  const user = userEvent.setup();
  estimateRedemptions({});
  renderModal();
  await fillRedemption(user);
  await user.type(principalInput(), "1000");
  assert.ok(
    await screen.findByText(messages["portfolio-ca-amount-received-no-estimate"]),
  );
  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(submitted().amountReceived, undefined);
});

test("a redemption can be saved when the estimate fails", async () => {
  const user = userEvent.setup();
  vi.spyOn(api, "get").mockRejectedValue(new Error("Network Error"));
  renderModal();
  await fillRedemption(user);
  await user.type(principalInput(), "1000");
  assert.ok(
    await screen.findByText(messages["portfolio-ca-amount-received-no-estimate"]),
  );
  await user.type(receivedInput(), "1050");
  await user.click(
    screen.getByRole("button", { name: messages["add-transaction"] }),
  );
  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(submitted().amountReceived, 1050);
});

test("a redemption stops waiting for an estimate that never comes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const get = vi.spyOn(api, "get").mockReturnValue(new Promise(() => {}));
    renderModal();
    await fillRedemption(user);
    await user.type(principalInput(), "1000");
    const save = screen.getByRole<HTMLButtonElement>("button", {
      name: messages["add-transaction"],
    });
    await waitFor(() => assert.equal(get.mock.calls.length, 1));
    assert.ok(save.disabled);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    assert.ok(!save.disabled);
    assert.ok(
      screen.getByText(messages["portfolio-ca-amount-received-no-estimate"]),
    );
  } finally {
    vi.useRealTimers();
  }
});

for (const [locale, localeMessages, example] of [
  ["pt", ptMessages, "Ex.: comprado antes dos resultados"],
  ["es", esMessages, "Ej.: comprado antes de los resultados"],
  ["it", itMessages, "es. comprato prima dei risultati"],
  ["fr", frMessages, "ex. acheté juste avant les résultats"],
  ["de", deMessages, "z.\u00a0B. kurz vor den Quartalszahlen gekauft"],
] as const) {
  test(`the notes example is in ${locale}`, () => {
    renderModal(locale, localeMessages);

    assert.equal(
      screen
        .getByRole("textbox", { name: localeMessages.notes })
        .getAttribute("placeholder"),
      example,
    );
  });
}
