import assert from "node:assert/strict";

import { test } from "vitest";

import { getAccountsCashflowCurrencyCode } from "./account-display-logic";

test("accounts cashflow uses provided display currency code", () => {
  assert.equal(getAccountsCashflowCurrencyCode("EUR"), "EUR");
  assert.equal(getAccountsCashflowCurrencyCode("USD"), "USD");
});
