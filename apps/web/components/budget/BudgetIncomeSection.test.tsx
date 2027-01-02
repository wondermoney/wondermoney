// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import type {
  BudgetIncome,
  GoalContributions,
} from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import { BudgetIncomeSection, OverIncomeWarning } from "./BudgetIncomeSection";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  refresh: vi.fn(),
  canWrite: true,
}));
vi.mock("@/lib/api/api", () => ({
  default: { post: mocks.post, patch: mocks.patch, delete: mocks.delete },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({ canWrite: mocks.canWrite }),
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
beforeEach(() => {
  mocks.canWrite = true;
  for (const mock of [mocks.post, mocks.patch, mocks.delete, mocks.refresh])
    mock.mockReset().mockResolvedValue({ data: {} });
});
afterEach(cleanup);

const salary: BudgetIncome = {
  budgetTemplateIncomeKey: 4,
  name: "Salary",
  amount: 2000,
  recurrency: "MONTHLY",
};
// 2,200 once a year, as the budget keeps it.
const allowance: BudgetIncome = {
  budgetTemplateIncomeKey: 5,
  name: "Allowance",
  amount: 183.33,
  recurrency: "ANNUALLY",
};

function renderIncome(
  incomes: BudgetIncome[],
  planned = 1500,
  goals?: GoalContributions | null,
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...budgetMessages }}
      >
        <OverIncomeWarning
          incomes={incomes}
          planned={planned}
          goals={goals}
          currency="EUR"
        />
        <BudgetIncomeSection
          budgetKey={9} budgetMonth={202612}
          incomes={incomes}
          planned={planned}
          goals={goals}
          currency="EUR"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const amountField = () =>
  within(screen.getByRole("dialog")).getByLabelText(/^Amount/);

test("shows what the plan leaves of the income, without a warning", () => {
  renderIncome([salary, allowance]);

  const section = screen.getByRole("region", { name: "Income" });
  assert.match(section.textContent ?? "", /Left to plan€683\.33/);
  assert.equal(screen.queryByRole("note"), null);
});

test("warns by how much a plan passes the income", () => {
  renderIncome([salary], 2150);

  assert.match(
    screen.getByRole("note").textContent ?? "",
    /€150\.00 a month more than your income/,
  );
});

const goalsOf = (amount: number, unconvertedCurrencies: string[] = []) => ({
  amount,
  unconvertedCurrencies,
  unconvertedGoals: unconvertedCurrencies.length,
});

test("takes what the budget counts for goals off what is left to plan, on its own line", () => {
  renderIncome([salary], 1500, goalsOf(300));

  assert.match(
    screen.getByRole("region", { name: "Income" }).textContent ?? "",
    /Planned€1,500\.00Goals€300\.00Left to plan€200\.00/,
  );
  assert.equal(screen.queryByRole("note"), null);
});

test("warns when categories and goals together pass the income", () => {
  renderIncome([salary], 1800, goalsOf(350));

  assert.match(screen.getByRole("note").textContent ?? "", /goals.*€150\.00/);
});

test("says which goals no exchange rate reaches", () => {
  renderIncome([salary], 1500, goalsOf(0, ["CHF"]));

  assert.match(screen.getByRole("note").textContent ?? "", /1 goal in CHF/);
  assert.match(
    screen.getByRole("region", { name: "Income" }).textContent ?? "",
    /Goals€0\.00Left to plan€500\.00/,
  );
});

test("has no goals line in a budget that counts none", () => {
  for (const goals of [null, goalsOf(0)]) {
    renderIncome([salary], 1500, goals);
    assert.equal(screen.queryByText("Goals"), null);
    cleanup();
  }
});

test("does not warn when there is no income to compare with", () => {
  renderIncome([]);

  assert.equal(screen.queryByRole("note"), null);
});

test("adds the full tax refund when recurring income is switched off", async () => {
  const user = renderIncome([salary]);
  await user.click(screen.getByRole("button", { name: "Add income" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText(/^Name/), "Tax refund");
  await user.click(dialog.getByRole("switch"));
  await user.clear(amountField());
  await user.type(amountField(), "1200");
  await user.click(dialog.getByRole("button", { name: /^Add/ }));

  await waitFor(() => assert.equal(mocks.post.mock.calls.length, 1));
  assert.deepEqual(mocks.post.mock.calls[0][1].incomes, [
    { name: "Tax refund", amount: 1200, isRecurrent: false, recurrency: "ONE_TIME", oneTimeMonth: 202612 },
  ]);
});

test("reopens a refund as one-time and keeps cents when correcting the amount", async () => {
  const user = renderIncome([
    { ...salary, name: "Refund", amount: 1200.01, oneTimeMonth: 202612 },
  ]);
  assert.match(screen.getByRole("region", { name: "Income" }).textContent ?? "", /€1,200.01/);
  await user.click(screen.getByRole("button", { name: "Edit Refund" }));
  assert.equal(screen.getByRole("switch").getAttribute("aria-checked"), "false");
  assert.equal(screen.queryByRole("combobox"), null);
  await user.clear(amountField());
  await user.type(amountField(), "1200.07");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => assert.equal(mocks.patch.mock.calls.length, 1));
  assert.deepEqual(mocks.patch.mock.calls[0][1], {
    amount: 1200.07, isRecurrent: false, recurrency: "ONE_TIME", oneTimeMonth: 202612,
  });
});

test("edits a yearly income by its payment and saves the monthly equivalent", async () => {
  const user = renderIncome([salary, allowance]);
  await user.click(screen.getByRole("button", { name: "Edit Allowance" }));
  assert.match((amountField() as HTMLInputElement).value, /^2,?200$/);

  await user.clear(amountField());
  await user.type(amountField(), "1200");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.deepEqual(mocks.patch.mock.calls, [
    [
      "/v1/budget/9/incomes/5",
      { amount: 100, isRecurrent: true, recurrency: "ANNUALLY" },
    ],
  ]);
  assert.equal(mocks.refresh.mock.calls.length, 1);
});

test("an edit sends only the name when only that was changed, and nothing when nothing was", async () => {
  const user = renderIncome([allowance]);
  const save = () => user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Edit Allowance" }));
  await save();
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(mocks.patch.mock.calls.length, 0);

  // The first save may have arrived, so the name put back is sent.
  mocks.patch.mockRejectedValueOnce(new Error("offline"));
  await user.click(screen.getByRole("button", { name: "Edit Allowance" }));
  const name = within(screen.getByRole("dialog")).getByLabelText(/^Name/);
  await user.type(name, "s");
  await save();
  await waitFor(() => assert.equal(mocks.patch.mock.calls.length, 1));
  await user.type(name, "{Backspace}");
  await save();
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.deepEqual(
    mocks.patch.mock.calls.map(([, body]) => body),
    [{ name: "Allowances" }, { name: "Allowance" }],
  );
});

test("keeps the dialog and what was typed when saving fails", async () => {
  mocks.patch.mockRejectedValue(new Error("offline"));
  const user = renderIncome([salary]);
  await user.click(screen.getByRole("button", { name: "Edit Salary" }));
  await user.clear(amountField());
  await user.type(amountField(), "1800");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(mocks.patch.mock.calls.length, 1));
  assert.match((amountField() as HTMLInputElement).value, /1,?800/);
  assert.equal(mocks.refresh.mock.calls.length, 0);
});

test("reads the page again when the answer to an added income is lost, and keeps the dialog", async () => {
  mocks.post.mockRejectedValue(new Error("connection lost"));
  const user = renderIncome([salary]);
  await user.click(screen.getByRole("button", { name: "Add income" }));
  await user.type(
    within(screen.getByRole("dialog")).getByLabelText(/^Name/),
    "Rent",
  );
  await user.type(amountField(), "300");
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: /^Add/ }),
  );

  await waitFor(() => assert.equal(mocks.refresh.mock.calls.length, 1));
  assert.equal(mocks.post.mock.calls.length, 1);
  assert.match((amountField() as HTMLInputElement).value, /300/);
});

test("deletes an income only once confirmed", async () => {
  const user = renderIncome([salary]);
  await user.click(screen.getByRole("button", { name: "Delete Salary" }));
  assert.equal(mocks.delete.mock.calls.length, 0);

  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Delete",
    }),
  );
  await waitFor(() =>
    assert.deepEqual(mocks.delete.mock.calls, [["/v1/budget/9/incomes/4"]]),
  );
});

test("an income being typed stays when the person can only view now, and no other opens", async () => {
  const client = new QueryClient();
  const page = () => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ ...commonMessages, ...budgetMessages }}>
        <BudgetIncomeSection budgetKey={9} budgetMonth={202612} incomes={[salary]} planned={1500} currency="EUR" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(page());
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Edit.*Salary/ }));
  await user.clear(amountField());
  await user.type(amountField(), "2100");

  mocks.canWrite = false;
  view.rerender(page());
  assert.equal((amountField() as HTMLInputElement).value, "2100");

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(screen.queryByRole("button", { name: /Edit.*Salary/ }), null);
});

test("leaves the actions out for a viewer", () => {
  mocks.canWrite = false;
  renderIncome([salary]);

  assert.equal(screen.queryByRole("button"), null);
});
