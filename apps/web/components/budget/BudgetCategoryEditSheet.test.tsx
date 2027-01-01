// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BudgetEditPlan } from "@wondermoney/shared/budget-recurrence";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import enBudget from "../../messages/en/budget.json";
import enCommon from "../../messages/en/common.json";
import { BudgetCategoryEditSheet } from "./BudgetCategoryEditSheet";

const enMessages = { ...enCommon, ...enBudget };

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

type Overrides = Partial<typeof category> & { adjustment?: number; recurrency?: number; rolloverEnabled?: boolean };
type Options = { client?: QueryClient; currency?: string; locale?: string; review?: BudgetEditPlan };

function sheet(
  overrides: Overrides = {},
  { client = new QueryClient(), currency = "EUR", locale = "en", review }: Options = {},
) {
  return (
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
          review={review}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function renderSheet(overrides?: Overrides, options?: Options) {
  render(sheet(overrides, options));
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
    adjustment: undefined,
    amount: 12.5,
    applyToFollowingMonths: true,
    budgetKey: 3,
    categoryKey: 7,
    month: 5,
    recurrency: "MONTHLY",
    removeAdjustments: undefined,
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

const texts = enBudget.budgetAdjustment;
const sentTo = (call = 0) => mocks.mutateAsync.mock.calls[call]?.[0] as Record<string, unknown>;
const save = () => userEvent.click(screen.getByRole("button", { name: enMessages.save }));
const refusal = (code: string) => Object.assign(new Error(code), { response: { data: { code } } });
const rolloverSwitch = () => screen.getByRole("switch", { name: enMessages["budget-rollover-toggle"] });

test("turning rollover on offers a starting balance and saves both", async () => {
  renderSheet();
  assert.equal(screen.queryByRole("textbox", { name: texts.starting }), null);

  await userEvent.click(rolloverSwitch());
  await userEvent.type(screen.getByRole("textbox", { name: texts.starting }), "400");
  // A starting balance is what is already there: there is nothing to take out of yet.
  assert.equal(screen.queryByRole("radio", { name: texts["take-out"] }), null);
  await save();

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal(sentTo().adjustment, 400);
  assert.equal(sentTo().rolloverEnabled, true);
  assert.equal(sentTo().amount, undefined);
});

test("rollover can be turned on without a starting balance", async () => {
  renderSheet();
  await userEvent.click(rolloverSwitch());
  await save();

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal(sentTo().adjustment, undefined);
});

test("a saved adjustment opens as it is, and saving without a change sends nothing", async () => {
  renderSheet({ adjustment: -30.5, rolloverEnabled: true });
  assert.equal((screen.getByRole("textbox", { name: texts.label }) as HTMLInputElement).value, "30.5");
  assert.equal((screen.getByRole("radio", { name: texts["take-out"] }) as HTMLInputElement).checked, true);
  await save();

  await vi.waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
  assert.equal(mocks.mutateAsync.mock.calls.length, 0);
});

test("taking out sends a negative amount, and an empty field removes the adjustment", async () => {
  renderSheet({ rolloverEnabled: true });
  await userEvent.type(screen.getByRole("textbox", { name: texts.label }), "12.5");
  await userEvent.click(screen.getByRole("radio", { name: texts["take-out"] }));
  await save();
  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal(sentTo().adjustment, -12.5);

  cleanup();
  renderSheet({ adjustment: 40, rolloverEnabled: true });
  await userEvent.clear(screen.getByRole("textbox", { name: texts.label }));
  await save();
  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 2));
  assert.equal(sentTo(1).adjustment, null);
});

for (const value of ["-5", "1.005", "abc"]) {
  test(`${value} is not an adjustment`, async () => {
    renderSheet({ rolloverEnabled: true });
    await userEvent.type(screen.getByRole("textbox", { name: texts.label }), value);
    await save();

    await screen.findByText(texts.invalid);
    assert.equal(mocks.mutateAsync.mock.calls.length, 0);
  });
}

test("a refusal to take out more than is left is said at the field, and the form stays open", async () => {
  mocks.mutateAsync.mockRejectedValueOnce(refusal("budget_adjustment_over_left"));
  renderSheet({ rolloverEnabled: true });
  await userEvent.type(screen.getByRole("textbox", { name: texts.label }), "500");
  await userEvent.click(screen.getByRole("radio", { name: texts["take-out"] }));
  await save();

  await screen.findByText(texts["over-left"]);
  assert.equal(mocks.onOpenChange.mock.calls.length, 0);
});

test("turning rollover off asks before it removes an adjustment, and only removes it once agreed", async () => {
  mocks.mutateAsync.mockRejectedValueOnce(refusal("budget_adjustment_removal_unconfirmed"));
  renderSheet({ adjustment: 40, rolloverEnabled: true });
  const input = screen.getByRole("textbox", { name: texts.label });
  await userEvent.clear(input);
  await userEvent.type(input, "abc");
  await userEvent.click(rolloverSwitch());
  await save();

  await screen.findByText(texts["remove-title"]);
  assert.equal(sentTo().removeAdjustments, undefined);
  assert.equal(mocks.onOpenChange.mock.calls.length, 0);
  const remove = screen.getByRole("button", { name: texts["remove-confirm"] });
  assert.ok(remove.classList.contains("bg-destructive"));
  await userEvent.click(remove);

  await vi.waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
  assert.equal(sentTo(1).removeAdjustments, true);
  assert.equal(sentTo(1).rolloverEnabled, false);
});

test("keeping the adjustment leaves the form open and saves nothing more", async () => {
  mocks.mutateAsync.mockRejectedValueOnce(refusal("budget_adjustment_removal_unconfirmed"));
  renderSheet({ adjustment: 40, rolloverEnabled: true });
  await userEvent.click(rolloverSwitch());
  await save();
  await screen.findByText(texts["remove-title"]);
  await userEvent.click(screen.getByRole("button", { name: enMessages.cancel }));

  await vi.waitFor(() => assert.equal(screen.queryByText(texts["remove-title"]), null));
  assert.equal(mocks.mutateAsync.mock.calls.length, 1);
  assert.equal(mocks.onOpenChange.mock.calls.length, 0);
});

const adjustment = () => screen.getByRole("textbox", { name: texts.label });
const typeAmount = async (value: string) => {
  const input = screen.getByRole("textbox", { name: enMessages.amount });
  await userEvent.clear(input);
  await userEvent.type(input, value);
};
const pickQuarterly = async () => {
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(await screen.findByRole("option", { name: enMessages.recurrency_quarterly }));
};

// The API test "gives the following months the same plan" sends the whole plan and reads every month.
for (const [changed, change, forward, oneMonth] of [
  ["amount", () => typeAmount("120"), { amount: 120, recurrency: "ANNUALLY" }, { amount: 120 }],
  ["recurrence", pickQuarterly, { amount: 100, recurrency: "QUARTERLY" }, { recurrency: "QUARTERLY" }],
  ["adjustment", () => userEvent.type(adjustment(), "5"), { adjustment: 5 }, { adjustment: 5 }],
  ["rollover", () => userEvent.click(rolloverSwitch()), { rolloverEnabled: false }, { rolloverEnabled: false }],
] as const) {
  for (const [scope, applyToFollowingMonths, expected] of [
    ["the following months", true, forward],
    ["this month only", false, oneMonth],
  ] as const) {
    test(`changing only the ${changed} for ${scope} sends ${Object.keys(expected).join(" and ")}`, async () => {
      renderSheet({ recurrency: 1, rolloverEnabled: true });
      await change();
      if (!applyToFollowingMonths)
        await userEvent.click(screen.getByRole("checkbox", { name: enMessages["apply-change-months"] }));
      await save();

      await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
      assert.deepEqual(JSON.parse(JSON.stringify(sentTo())), {
        ...expected,
        applyToFollowingMonths,
        budgetKey: 3,
        categoryKey: 7,
        month: 5,
        year: 2026,
      });
    });
  }
}

/** The sheet as it opened, then the same sheet once a refresh brought in what someone else saved. */
function renderThenRefresh(opened: Overrides, refreshed: Overrides) {
  const client = new QueryClient();
  const view = render(sheet(opened, { client }));
  view.rerender(sheet(refreshed, { client }));
}

test("an adjustment that arrives while the sheet is open survives a save of the plan", async () => {
  renderThenRefresh({ rolloverEnabled: true }, { adjustment: 400, rolloverEnabled: true });
  const input = screen.getByRole("textbox", { name: enMessages.amount });
  await userEvent.clear(input);
  await userEvent.type(input, "120");
  await save();

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal(sentTo().amount, 120);
  assert.equal(sentTo().adjustment, undefined);
});

test("rollover turned off over an adjustment the sheet did not know still asks", async () => {
  mocks.mutateAsync.mockRejectedValueOnce(refusal("budget_adjustment_removal_unconfirmed"));
  renderThenRefresh({ rolloverEnabled: true }, { adjustment: 400, rolloverEnabled: true });
  await userEvent.click(rolloverSwitch());
  await save();

  await screen.findByText(texts["remove-title"]);
  // Nothing about the amount is sent: only the answer to the question may remove it.
  assert.equal(sentTo().adjustment, undefined);
  await userEvent.click(screen.getByRole("button", { name: texts["remove-confirm"] }));
  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 2));
  assert.equal(sentTo(1).removeAdjustments, true);
  assert.equal(sentTo(1).rolloverEnabled, false);
});

const review: BudgetEditPlan = {
  adjustment: 0,
  budgeted: 100,
  currency: "EUR",
  expiresAt: Date.now() + 86_400_000,
  goals: 0,
  id: 7,
  incomes: [],
  rolledOver: 0,
  rolloverEnabled: false,
  rolloverIncomplete: false,
  spent: 120,
  totalPlanned: 100,
};
const following = () => screen.getByRole("checkbox", { name: enMessages["apply-change-months"] });
const isChecked = () => following().getAttribute("aria-checked");

for (const [place, options] of [["the budget month", {}], ["the overspending review", { review }]] as const) {
  // The API test "carries what the editors save by default" sends this body and reads both months.
  test(`from ${place}, the defaults save a starting balance the next month can carry`, async () => {
    renderSheet({ budgeted: 50 }, options);
    await userEvent.click(rolloverSwitch());
    await userEvent.type(screen.getByRole("textbox", { name: texts.starting }), "400");
    assert.equal(isChecked(), "true");
    assert.equal(screen.queryByText(texts["starting-this-month"]), null);
    await save();

    await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
    assert.deepEqual(JSON.parse(JSON.stringify(sentTo())), {
      adjustment: 400,
      applyToFollowingMonths: true,
      budgetKey: 3,
      categoryKey: 7,
      month: 5,
      rolloverEnabled: true,
      year: 2026,
    });
  });
}

test("turning rollover on covers the following months until it is turned back off", async () => {
  renderSheet({}, { review });
  assert.equal(isChecked(), "false");
  await userEvent.click(rolloverSwitch());
  assert.equal(isChecked(), "true");
  await userEvent.click(rolloverSwitch());
  assert.equal(isChecked(), "false");
});

test("a scope the person picked stays, and this month only says the starting balance ends with it", async () => {
  renderSheet({}, { review });
  await userEvent.click(following());
  await userEvent.click(following());
  await userEvent.click(rolloverSwitch());
  assert.equal(isChecked(), "false");
  assert.equal(screen.queryByText(texts["starting-this-month"]), null);
  await userEvent.type(screen.getByRole("textbox", { name: texts.starting }), "400");
  screen.getByText(texts["starting-this-month"]);
  await save();

  await vi.waitFor(() => assert.equal(mocks.mutateAsync.mock.calls.length, 1));
  assert.equal(sentTo().applyToFollowingMonths, false);
});

test("switching off and on a rollover that was already on leaves the scope alone", async () => {
  renderSheet({ rolloverEnabled: true }, { review: { ...review, rolloverEnabled: true } });
  await userEvent.click(rolloverSwitch());
  await userEvent.click(rolloverSwitch());
  assert.equal(isChecked(), "false");
});
