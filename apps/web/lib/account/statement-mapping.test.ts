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
  });
});

test("picked money-out and money-in columns replace a matched single amount", () => {
  const current = { ...INITIAL, columns: { credit: 3, date: 0, debit: 2 } };

  assert.deepEqual(keepPickedColumns(INITIAL, current, MATCHED).columns, {
    balance: 4,
    credit: 3,
    date: 0,
    debit: 2,
    description: 1,
  });
});

test("a picked single amount replaces matched money-out and money-in columns", () => {
  const current = { ...INITIAL, columns: { amount: 5, date: 0 } };
  const matched = {
    ...MATCHED,
    columns: { credit: 3, date: 0, debit: 2, description: 1 },
  };

  assert.deepEqual(keepPickedColumns(INITIAL, current, matched).columns, {
    amount: 5,
    date: 0,
    description: 1,
  });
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
