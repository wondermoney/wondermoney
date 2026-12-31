// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";

import germanMessages from "../../messages/de/common.json";
import commonMessages from "../../messages/en/common.json";
import { RecurringEditSheet } from "./RecurringEditSheet";

const h = vi.hoisted(() => ({
  update: vi.fn(),
  onClose: vi.fn(),
  toastError: vi.fn(),
  categoriesFailed: false,
}));
vi.mock("@/lib/api/recurring/useRecurringMutations", () => ({
  useUpdateRecurring: () => ({ mutateAsync: h.update }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () =>
    h.categoriesFailed
      ? { data: undefined, isError: true }
      : {
          data: { categories: [{ categoryKey: 3, name: "Home", children: [] }] },
          isError: false,
        },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { error: h.toastError, success: vi.fn() },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  h.update.mockReset();
  h.onClose.mockReset();
  h.toastError.mockReset();
  h.categoriesFailed = false;
});

const rent: RecurringItem = {
  recurringSeriesKey: 7,
  type: "bill",
  status: "confirmed",
  source: "detected",
  confidenceScore: 100,
  displayName: "RENT 0042",
  normalizedMerchantKey: "rent",
  cadence: "monthly",
  cadenceConfidence: 100,
  amountType: "fixed",
  occurrenceCount: 3,
  expectedAmount: 850,
  category: { categoryKey: 3, name: "Home" },
  currency: { currencyKey: 2, code: "EUR" },
};

const sheet = (item: RecurringItem, locale: "de" | "en" = "en") => (
  <NextIntlClientProvider
    locale={locale}
    messages={locale === "de" ? germanMessages : commonMessages}
  >
    <RecurringEditSheet item={item} currencyCode="EUR" onClose={h.onClose} />
  </NextIntlClientProvider>
);
const open = (item: RecurringItem = rent, locale: "de" | "en" = "en") =>
  render(sheet(item, locale));
const field = (name: string) =>
  screen.getByRole<HTMLInputElement>("textbox", { name });
const retype = async (name: string, value: string) => {
  await userEvent.clear(field(name));
  if (value) await userEvent.type(field(name), value);
};
const choose = async (name: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name }));
  await userEvent.click(screen.getByRole("option", { name: option }));
};
const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));

test("sends only what was corrected", async () => {
  open();
  await retype("Name", " Rent ");
  await choose("Frequency", "Quarterly");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, displayName: "Rent", cadence: "quarterly" }],
    ]),
  );
  assert.equal(h.onClose.mock.calls.length, 1);
});

test("saving without a change asks the API for nothing", async () => {
  open();
  await save();

  await waitFor(() => assert.equal(h.onClose.mock.calls.length, 1));
  assert.equal(h.update.mock.calls.length, 0);
});

test("an amount with three decimals opens as it is, and is not sent when only the name changes", async () => {
  open({ ...rent, expectedAmount: 1.234, currency: { currencyKey: 9, code: "KWD" } });
  assert.equal(field("Expected amount").value, "1.234");
  await retype("Name", "Rent");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, displayName: "Rent" }],
    ]),
  );
});

test("a payment made variable has a range and no fixed amount, and a fixed one the reverse", async () => {
  open();
  await choose("Amount", "Variable range");
  assert.equal(screen.queryByRole("textbox", { name: "Expected amount" }), null);
  await retype("Minimum amount", "40.5");
  await retype("Maximum amount", "60");
  await save();
  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [
        {
          recurringSeriesKey: 7,
          amountType: "variable",
          expectedAmount: null,
          expectedAmountMin: 40.5,
          expectedAmountMax: 60,
        },
      ],
    ]),
  );
  cleanup();
  h.update.mockReset();

  open({
    ...rent,
    amountType: "variable",
    expectedAmount: null,
    expectedAmountMin: 40,
    expectedAmountMax: 60,
  });
  await choose("Amount", "Fixed amount");
  await retype("Expected amount", "55");
  await save();
  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [
        {
          recurringSeriesKey: 7,
          amountType: "fixed",
          expectedAmount: 55,
          expectedAmountMin: null,
          expectedAmountMax: null,
        },
      ],
    ]),
  );
});

test("reads the amount in the reader's number format", async () => {
  open(rent, "de");
  await retype(germanMessages.recurring.expectedCharge, "1.234,56");
  await userEvent.click(
    screen.getByRole("button", { name: germanMessages.save }),
  );

  await waitFor(() =>
    assert.equal(h.update.mock.calls[0]?.[0].expectedAmount, 1234.56),
  );
});

test("refuses a blank name, a negative amount and a range the wrong way round", async () => {
  open();
  await retype("Name", "  ");
  await retype("Expected amount", "-5");
  await save();
  assert.ok(await screen.findByText("Enter a name of up to 255 characters"));
  assert.ok(screen.getByText("Enter an amount of zero or more"));

  // The bad fixed amount goes away with its field and does not block the range.
  await retype("Name", "Rent");
  await choose("Amount", "Variable range");
  await retype("Minimum amount", "60");
  await retype("Maximum amount", "40");
  await save();
  assert.ok(
    await screen.findByText(
      "The minimum amount must not exceed the maximum amount",
    ),
  );
  assert.equal(h.update.mock.calls.length, 0);
  await retype("Maximum amount", "80");
  await save();
  await waitFor(() => assert.equal(h.update.mock.calls.length, 1));
});

test("can leave the payment without a category", async () => {
  open();
  await userEvent.click(screen.getByRole("button", { name: "Uncategorized" }));
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, categoryKey: null }],
    ]),
  );
});

test("keeps the category when the list of them could not be read", async () => {
  h.categoriesFailed = true;
  open();
  assert.ok(
    screen.getByText("Categories are unavailable. The current category is kept."),
  );
  await choose("Type", "Subscription");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, type: "subscription" }],
    ]),
  );
});

test("a refused save says so and keeps the sheet open", async () => {
  h.update.mockRejectedValue(new Error("offline"));
  open();
  await retype("Name", "Rent");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.toastError.mock.calls, [
      ["Could not update this recurring payment."],
    ]),
  );
  assert.equal(h.onClose.mock.calls.length, 0);
});

const CONFIRMS = "Saving also confirms this payment.";

test("correcting a payment still to be reviewed confirms it, since detection rewrites one that is not", async () => {
  open({ ...rent, status: "candidate" });
  assert.ok(screen.getByText(CONFIRMS, { exact: false }));
  await retype("Name", "Rent");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, displayName: "Rent", status: "confirmed" }],
    ]),
  );
});

test("saving a payment still to be reviewed confirms it even with nothing to correct, as the sheet says", async () => {
  open({ ...rent, status: "candidate" });
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, status: "confirmed" }],
    ]),
  );
});

test.each(["confirmed", "dismissed", "paused", "ended"] as const)(
  "a %s payment keeps its state when it is corrected",
  async (status) => {
    open({ ...rent, status });
    assert.equal(screen.queryByText(CONFIRMS, { exact: false }), null);
    await retype("Name", "Rent");
    await save();

    await waitFor(() =>
      assert.deepEqual(h.update.mock.calls, [
        [{ recurringSeriesKey: 7, displayName: "Rent" }],
      ]),
    );
  },
);

test("a change read again while the sheet is open is not sent back as it was", async () => {
  const view = open();
  view.rerender(
    sheet({
      ...rent,
      displayName: "Flat",
      cadence: "quarterly",
      expectedAmount: 900,
      category: undefined,
    }),
  );
  await choose("Type", "Subscription");
  await save();

  await waitFor(() =>
    assert.deepEqual(h.update.mock.calls, [
      [{ recurringSeriesKey: 7, type: "subscription" }],
    ]),
  );
});
