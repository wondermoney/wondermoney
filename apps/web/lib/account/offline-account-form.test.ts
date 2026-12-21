import assert from "node:assert/strict";

import { test } from "vitest";

import { createOfflineAccountFormSchema } from "./offline-account-form";

const t = (key: string) => key;
const values = { name: "My account", currencyId: "151" };

test("validates the name the same way as the account API", () => {
  const schema = createOfflineAccountFormSchema(t, "en", true);
  assert.equal(
    schema.parse({ ...values, name: "  Cash  ", currentBalance: "" }).name,
    "Cash",
  );
  for (const name of ["   ", "a".repeat(101)]) {
    assert.equal(
      schema.safeParse({ ...values, name, currentBalance: "" }).success,
      false,
    );
  }
});

test("first-account quick add starts at zero with a blank or zero opening balance", () => {
  const schema = createOfflineAccountFormSchema(t, "en", true);
  for (const balance of ["", "  ", "0"]) {
    assert.equal(
      schema.parse({ ...values, currentBalance: balance }).currentBalance,
      0,
    );
  }
});

test("quick add reads locale balances and debt, and refuses unreadable or oversized input", () => {
  const schema = createOfflineAccountFormSchema(t, "pt", true);
  assert.equal(
    schema.parse({ ...values, currentBalance: "-1.234,56" }).currentBalance,
    -1234.56,
  );
  for (const balance of ["1.2.3", "1000000000000", "-1000000000000"]) {
    assert.equal(
      schema.safeParse({ ...values, currentBalance: balance }).success,
      false,
    );
  }
});

test("the existing account form still requires a nonzero balance", () => {
  const schema = createOfflineAccountFormSchema(t, "en");
  for (const balance of ["", "0"]) {
    assert.equal(
      schema.safeParse({ ...values, currentBalance: balance }).success,
      false,
    );
  }
  assert.equal(
    schema.parse({ ...values, currentBalance: "-10" }).currentBalance,
    -10,
  );
});
