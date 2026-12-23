import assert from "node:assert/strict";

import { test } from "vitest";

import type { StatementMapping } from "@/lib/api/account/usePreviewAccountCsvImport";

import { keepPickedColumns } from "./statement-mapping";

const INITIAL: StatementMapping = {
  columns: { date: 0 },
  dateFormat: "DMY",
  decimalSeparator: ".",
  headerRowIndex: 0,
  invertAmounts: false,
};
const MATCHED: StatementMapping = {
  columns: { amount: 2, balance: 4, date: 0, description: 1 },
  dateFormat: "YMD",
  decimalSeparator: ",",
  headerRowIndex: 3,
  invertAmounts: true,
};

test("takes the match as it stands when nothing was picked", () => {
  assert.equal(keepPickedColumns(INITIAL, INITIAL, MATCHED), MATCHED);
});

test("a picked column stays, and is taken from the field the match gave it to", () => {
  const current = { ...INITIAL, columns: { date: 0, description: 4 } };

  assert.deepEqual(keepPickedColumns(INITIAL, current, MATCHED), {
    ...MATCHED,
    columns: { amount: 2, date: 0, description: 4 },
    invertAmounts: true,
  });
});

test("picked money-out and money-in columns replace a matched single amount, and its sign", () => {
  const current = { ...INITIAL, columns: { credit: 3, date: 0, debit: 2 } };

  // `invertAmounts` was the match's for its own amount column: here it would import a purchase as
  // money in. The formats are the file's, and stay.
  assert.deepEqual(keepPickedColumns(INITIAL, current, MATCHED), {
    ...MATCHED,
    columns: { balance: 4, credit: 3, date: 0, debit: 2, description: 1 },
    invertAmounts: false,
  });
});

test("a picked single amount replaces matched money-out and money-in columns, and their sign", () => {
  const current = { ...INITIAL, columns: { amount: 5, date: 0 } };
  const matched = {
    ...MATCHED,
    columns: { credit: 3, date: 0, debit: 2, description: 1 },
  };

  assert.deepEqual(keepPickedColumns(INITIAL, current, matched), {
    ...MATCHED,
    columns: { amount: 5, date: 0, description: 1 },
    invertAmounts: false,
  });
});

test("another amount column does not take the direction column the match read its own with", () => {
  const matched = {
    ...MATCHED,
    columns: { amount: 2, date: 0, description: 1, direction: 3 },
  };
  const initial = { ...INITIAL, columns: { amount: 2, date: 0, direction: 6 } };
  const own = keepPickedColumns(
    initial,
    { ...initial, columns: { amount: 5, date: 0, direction: 6 } },
    matched,
  );

  assert.equal(own.columns.direction, 6);
  assert.equal(own.invertAmounts, false);
  assert.equal(
    keepPickedColumns(
      INITIAL,
      { ...INITIAL, columns: { amount: 5, date: 0 } },
      matched,
    ).columns.direction,
    undefined,
  );
});

test("picking the amount column the match also found keeps how the match signs it", () => {
  const matched = {
    ...MATCHED,
    columns: { amount: 2, date: 0, description: 1, direction: 3 },
  };

  assert.deepEqual(
    keepPickedColumns(
      INITIAL,
      { ...INITIAL, columns: { amount: 2, date: 0 } },
      matched,
    ),
    matched,
  );
});

test("a picked money-in column keeps the money-out column found by name", () => {
  const initial = { ...INITIAL, columns: { date: 0, debit: 2 } };
  const current = { ...initial, columns: { credit: 3, date: 0, debit: 2 } };

  assert.deepEqual(
    keepPickedColumns(initial, current, {
      ...MATCHED,
      columns: { amount: 5, date: 0, description: 1 },
    }).columns,
    { credit: 3, date: 0, debit: 2, description: 1 },
  );
});

test("a date format, number format or sign the person changed stays", () => {
  const current: StatementMapping = {
    ...INITIAL,
    dateFormat: "MDY",
    invertAmounts: true,
  };

  assert.deepEqual(
    keepPickedColumns(INITIAL, current, { ...MATCHED, invertAmounts: false }),
    { ...MATCHED, dateFormat: "MDY", invertAmounts: true },
  );
});
