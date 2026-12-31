// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import { BudgetCategoryEditSheet } from "./BudgetCategoryEditSheet";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(async (_variables: unknown) => ({})),
  refresh: vi.fn(),
  onOpenChange: vi.fn(),
}));

vi.mock("@/lib/api/budget/useEditBudgetCategory", () => ({
  default: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock("@/lib/api/budget/useBudgetSuggestions", () => ({
  default: () => ({
    data: {
      categories: [
        {
          average: 100,
          categoryKey: 7,
          categoryName: "Groceries",
          hasEnoughData: true,
          median: 100,
          monthsWithData: 3,
          suggested: 105,
        },
      ],
      currencyCode: "EUR",
      months: 3,
      targetMonth: { month: 5, year: 2026 },
    },
  }),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  mocks.mutateAsync.mockClear();
  mocks.refresh.mockClear();
  mocks.onOpenChange.mockClear();
});

const category = {
  key: 7,
  name: "Groceries",
  budgeted: 100,
  icon: "cart",
  textColor: "",
  bgColor: "",
  isSystemCategory: false,
  spent: 0,
  subRows: [],
};

function renderSheet(
  overrides: Partial<typeof category> & { recurrency?: number; rolloverEnabled?: boolean } = {},
  { client = new QueryClient(), currency = "EUR", locale = "en" }: {
    client?: QueryClient;
    currency?: string;
    locale?: string;
  } = {},
) {
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale={locale} messages={enMessages}>
        <BudgetCategoryEditSheet
          budgetKey={3}
          year={2026}
          month={5}
          category={{ ...category, ...overrides }}
          currency={currency}
          open
          onOpenChange={mocks.onOpenChange}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return screen.getByRole("textbox", { name: enMessages.amount });
}

for (const [currency, budgeted, locale, expected] of [
  ["JPY", 1234, "en", "1234"],
  ["EUR", 12.34, "en", "12.34"],
  ["KWD", 1.234, "en", "1.234"],
  ["KWD", 1.234, "pt", "1,234"],
] as const) {
  test(`opening and saving a ${currency} plan in ${locale} preserves the original amount`, async () => {
    const input = renderSheet({ budgeted }, { currency, locale });
    assert.equal((input as HTMLInputElement).value, expected);

    await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

    await vi.waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
    assert.equal(mocks.mutateAsync.mock.calls.length, 0);
  });
}

async function submitAmount(value: string) {
  const input = renderSheet();
  await userEvent.clear(input);
  if (value) await userEvent.type(input, value);
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));
}

for (const [label, value, error] of [
  ["blank", "", "invalid-amount"],
  ["unreadable", "1.2.3", "invalid-amount"],
  ["zero", "0", "budget-amount-positive"],
] as const) {
  test(`a ${label} amount shows an inline error and saves nothing`, async () => {
    await submitAmount(value);

    await screen.findByText(enMessages[error]);
    assert.equal(mocks.mutateAsync.mock.calls.length, 0);
  });
}

test("an English reader's 1.000 is one, not a thousand", async () => {
  await submitAmount("1.000");

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal((mocks.mutateAsync.mock.calls[0]?.[0] as { amount: number }).amount, 1);
});

test("a comma-decimal amount is saved as the number the user meant, then the page refreshes", async () => {
  await submitAmount("12,5");

  await vi.waitFor(() => assert.equal(mocks.refresh.mock.calls.length, 1));
  assert.deepEqual(mocks.mutateAsync.mock.calls[0]?.[0], {
    amount: 12.5,
    applyToFollowingMonths: true,
    budgetKey: 3,
    categoryKey: 7,
    month: 5,
    recurrency: undefined,
    rolloverEnabled: undefined,
    year: 2026,
  });
});

test("the yearly preview reads a comma-decimal amount instead of showing NaN", async () => {
  const input = renderSheet();
  await userEvent.clear(input);
  await userEvent.type(input, "12,5");

  const sheet = screen.getByRole("dialog");
  assert.doesNotMatch(sheet.textContent ?? "", /NaN/);
  assert.match(sheet.textContent ?? "", /150/);
});

test("turning on rollover saves it for this and the following months", async () => {
  renderSheet();
  const toggle = screen.getByRole("switch", { name: enMessages["budget-rollover-toggle"] });
  assert.equal(toggle.getAttribute("aria-checked"), "false");

  await userEvent.click(toggle);
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  const sent = mocks.mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
  assert.equal(sent.rolloverEnabled, true);
  assert.equal(sent.applyToFollowingMonths, true);
  assert.equal(sent.amount, undefined);
  assert.equal(sent.recurrency, undefined);
});

test("a category with rollover on opens with the switch on, and turning it off for this month only says so", async () => {
  renderSheet({ rolloverEnabled: true });
  const toggle = screen.getByRole("switch", { name: enMessages["budget-rollover-toggle"] });
  assert.equal(toggle.getAttribute("aria-checked"), "true");

  await userEvent.click(toggle);
  await userEvent.click(
    screen.getByRole("checkbox", { name: enMessages["apply-change-months"] }),
  );
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  const sent = mocks.mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
  assert.equal(sent.rolloverEnabled, false);
  assert.equal(sent.applyToFollowingMonths, false);
});

test("applying the spending suggestion fills the amount and saves it", async () => {
  renderSheet();

  const applySuggestion = await screen.findByRole("button", {
    name: enMessages["budget-suggestion-apply"],
  });
  await userEvent.click(applySuggestion);
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal((mocks.mutateAsync.mock.calls[0]?.[0] as { amount: number }).amount, 105);
});

for (const [label, recurrency, amount, offered] of [
  ["yearly", 1, 1260, "€1,260.00 a year (€105.00 a month)"],
  ["twice-yearly", 2, 630, "€630.00 twice a year (€105.00 a month)"],
  ["quarterly", 4, 315, "€315.00 a quarter (€105.00 a month)"],
  ["14-times", 14, 90, "€90.00, 14 times a year (€105.00 a month)"],
] as const) {
  test(`a monthly suggestion for a ${label} category offers and saves the same yearly total`, async () => {
    renderSheet({ budgeted: 1, recurrency });

    screen.getByText(`Suggested from your spending: ${offered}`);
    await userEvent.click(screen.getByRole("button", { name: enMessages["budget-suggestion-apply"] }));
    await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

    await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
    assert.equal((mocks.mutateAsync.mock.calls[0]?.[0] as { amount: number }).amount, amount);
  });
}

test("changing the recurrence changes the suggestion on offer and leaves the typed amount alone", async () => {
  const input = renderSheet();
  screen.getByText("Suggested from your spending: €105.00");
  await userEvent.clear(input);
  await userEvent.type(input, "250");

  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(await screen.findByRole("option", { name: enMessages.recurrency_annually }));

  screen.getByText("Suggested from your spending: €1,260.00 a year (€105.00 a month)");
  assert.equal((input as HTMLInputElement).value, "250");
});

test("applying a budget edit forward invalidates cached later months and years", async () => {
  const client = new QueryClient();
  const keys = [
    ["budget-template-year-month", 3, 6, 2026],
    ["budget-template-year-month", 3, 1, 2027],
    ["budget-template-year", 3, 2027],
  ];
  for (const key of keys) client.setQueryData(key, {});
  const input = renderSheet({}, { client });
  await userEvent.clear(input);
  await userEvent.type(input, "250");
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));
  await vi.waitFor(() => assert.equal(mocks.refresh.mock.calls.length, 1));
  for (const key of keys)
    assert.equal(client.getQueryState(key)?.isInvalidated, true, key.join("/"));
});
