import assert from "node:assert/strict";

import { describe, test } from "vitest";

import { installmentAmounts, installmentPreview } from "./installment-amounts";

const sumCents = (amounts: number[]) =>
  amounts.reduce((total, amount) => total + Math.round(amount * 100), 0);

describe("installmentAmounts", () => {
  test("splits evenly when the total divides into whole cents", () => {
    assert.deepEqual(installmentAmounts(1200, 12, "EUR"), Array(12).fill(100));
  });

  test("gives the rounding remainder to the last installment", () => {
    const amounts = installmentAmounts(100, 3, "EUR");
    assert.deepEqual(amounts, [33.33, 33.33, 33.34]);
    assert.equal(sumCents(amounts), 10000);
  });

  test("the installments always add up to exactly the total", () => {
    for (const [total, count] of [
      [999.99, 7],
      [0.05, 2],
      [1234.56, 120],
      [10.01, 3],
      [49.9, 10],
    ] as const) {
      const amounts = installmentAmounts(total, count, "EUR");
      assert.equal(amounts.length, count);
      assert.equal(
        sumCents(amounts),
        Math.round(total * 100),
        `${total}/${count}`,
      );
      // Every installment but the last is the same floor amount.
      assert.equal(new Set(amounts.slice(0, -1)).size, 1);
    }
  });

  test("splits in the smallest amounts of the currency, as the API stores them", () => {
    assert.deepEqual(installmentAmounts(10_000, 3, "JPY"), [3333, 3333, 3334]);
    assert.deepEqual(installmentAmounts(99.5, 3, "JPY"), [33, 33, 34]);
    assert.deepEqual(installmentAmounts(5, 6, "JPY"), []);
    assert.deepEqual(installmentAmounts(100, 3, "KWD"), [33.333, 33.333, 33.334]);
    assert.deepEqual(installmentAmounts(0.006, 6, "KWD"), Array(6).fill(0.001));
    assert.deepEqual(installmentAmounts(1.0005, 2, "KWD"), [0.5, 0.501]);
  });

  test("returns nothing for inputs that are not a plan", () => {
    assert.deepEqual(installmentAmounts(0, 3, "EUR"), []);
    assert.deepEqual(installmentAmounts(-10, 3, "EUR"), []);
    assert.deepEqual(installmentAmounts(Number.NaN, 3, "EUR"), []);
    assert.deepEqual(installmentAmounts(100, 1, "EUR"), []);
    assert.deepEqual(installmentAmounts(100, 121, "EUR"), []);
    assert.deepEqual(installmentAmounts(100, 2.5, "EUR"), []);
  });

  test("rounds the total to cents as the API stores it, half away from zero on its digits", () => {
    assert.deepEqual(installmentAmounts(10.075, 3, "EUR"), [3.36, 3.36, 3.36]);
    assert.deepEqual(installmentAmounts(1.005, 2, "EUR"), [0.5, 0.51]);
  });

  test("returns nothing for a total the API refuses: fewer cents than installments", () => {
    assert.deepEqual(installmentAmounts(0.01, 2, "EUR"), []);
    assert.deepEqual(installmentAmounts(0.004, 2, "EUR"), []);
    assert.deepEqual(installmentAmounts(1e-7, 2, "EUR"), []);
  });
});

describe("installmentPreview", () => {
  test("names the regular and the last installment", () => {
    assert.deepEqual(installmentPreview(100, 3, "EUR"), {
      regular: 33.33,
      last: 33.34,
      count: 3,
    });
    assert.equal(installmentPreview(100, 1, "EUR"), null);
  });
});
