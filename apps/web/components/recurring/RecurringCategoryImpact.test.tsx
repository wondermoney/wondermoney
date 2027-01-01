// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";

import enCommon from "../../messages/en/common.json";
import { RecurringCategoryImpact } from "./RecurringCategoryImpact";

afterEach(cleanup);

const item: RecurringItem = {
  recurringSeriesKey: 3,
  type: "bill",
  status: "confirmed",
  source: "detected",
  confidenceScore: 100,
  displayName: "Utilities",
  normalizedMerchantKey: "utilities",
  cadence: "monthly",
  cadenceConfidence: 100,
  amountType: "fixed",
  occurrenceCount: 4,
  expectedAmount: 12,
  category: { categoryKey: 2, name: "Utilities" },
};

test("keeps an unknown-currency amount out of the euro group and its spoken label", () => {
  render(
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <RecurringCategoryImpact items={[
        item,
        { ...item, recurringSeriesKey: 4, expectedAmount: 15, currency: { currencyKey: 1, code: "EUR" } },
      ]} labels={{}} />
    </NextIntlClientProvider>,
  );

  assert.equal(screen.getAllByText("Utilities").length, 2);
  assert.ok(screen.getByText("€15.00"));
  assert.ok(screen.getAllByText("12.00").length > 0);
  assert.equal(screen.queryByText("12.00 euros"), null);
});

test("does not add up amounts without a currency, nor give them a share", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <RecurringCategoryImpact
        items={[item, { ...item, recurringSeriesKey: 5, expectedAmount: 30 }]}
        labels={{}}
      />
    </NextIntlClientProvider>,
  );

  assert.equal(screen.getAllByText("Utilities").length, 2);
  assert.doesNotMatch(container.textContent ?? "", /42\.00|%/);
});
