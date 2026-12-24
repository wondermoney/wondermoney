import assert from "node:assert/strict";

import { test } from "vitest";

import { loansProgress } from "./loans-progress";

const loan = {
  currency: { code: "EUR", currencyKey: 1 },
  openingPrincipalBalance: 1_000,
  originalPrincipal: null as number | null,
  outstandingPrincipal: 600,
  status: "ACTIVE" as const,
};

test("adds up what was borrowed and repaid, from the original principal when there is one", () => {
  assert.deepEqual(
    loansProgress(
      [loan, { ...loan, originalPrincipal: 3_000, outstandingPrincipal: 400 }],
      "EUR",
    ),
    { borrowed: 4_000, repaid: 3_000, percent: 75 },
  );
});

test("a loan already paid off or closed is not in the total owed, so not here either", () => {
  assert.equal(
    loansProgress(
      [loan, { ...loan, outstandingPrincipal: 0, status: "PAID_OFF" }],
      "EUR",
    )?.percent,
    40,
  );
});

test("loans in another currency than the totals are never added up", () => {
  const dollars = { ...loan, currency: { code: "USD", currencyKey: 2 } };
  assert.equal(loansProgress([loan, dollars], "EUR"), null);
  assert.equal(loansProgress([dollars], "EUR"), null);
  assert.equal(loansProgress([loan], null), null);
  assert.equal(loansProgress([], "EUR"), null);
});

test("owing more than was borrowed reads as nothing repaid", () => {
  assert.equal(
    loansProgress([{ ...loan, outstandingPrincipal: 1_200 }], "EUR")?.repaid,
    0,
  );
});
