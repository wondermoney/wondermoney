// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import budgetMessages from "../../messages/en/budget.json";
import { BudgetMonthLead } from "./BudgetMonthLead";

afterEach(cleanup);

function lead(spent: number, planned: number, currency: SupportedCurrencyCodes = "EUR") {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={budgetMessages}>
      <BudgetMonthLead
        monthName="November"
        planned={planned}
        spent={spent}
        overPlanCount={0}
        currency={currency}
      />
    </NextIntlClientProvider>,
  );
  const cell = container.querySelector("dl > div");
  return [cell?.querySelector("dt")?.textContent, cell?.querySelector("dd")?.textContent];
}

const label = (key: "left-in" | "overspent-in") =>
  budgetMessages.budgetPage[key].replace("{month}", "November");

test("a month spent exactly to its plan has nothing left and is not over", () => {
  assert.deepEqual(lead(0.1 + 0.2, 0.3), [label("left-in"), "€0.00"]);
});

test("the smallest amount past the plan is over it", () => {
  assert.deepEqual(lead(100.01, 100), [label("overspent-in"), "€0.01"]);
  cleanup();
  assert.deepEqual(lead(100.001, 100, "KWD" as SupportedCurrencyCodes), [label("overspent-in"), "KWD\u00a00.001"]);
});
