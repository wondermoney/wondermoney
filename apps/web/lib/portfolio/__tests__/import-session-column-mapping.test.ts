import assert from "node:assert/strict";

import { test } from "vitest";

import type { PortfolioImportSessionPreviewResponse } from "@/lib/api/portfolio/importSessionTypes";

import {
  getPortfolioImportInitialColumnMapping,
  getPortfolioImportInitialDerivedValues,
  getPortfolioImportInitialFixedValues,
  getPortfolioImportInitialLayout,
  getPortfolioImportInitialTransformations,
} from "../import-session-column-mapping";

test("uses confirmed layout when present", () => {
  const preview = {
    columnMapping: {
      confirmed: {
        layout: { headerRowIndex: 2, dataStartRowIndex: 3 },
      },
    },
  } satisfies Partial<PortfolioImportSessionPreviewResponse>;

  assert.deepEqual(
    getPortfolioImportInitialLayout(preview as PortfolioImportSessionPreviewResponse),
    { headerRowIndex: 2, dataStartRowIndex: 3 },
  );
});

test("uses suggestion layout when confirmation is absent", () => {
  const preview = {
    columnMapping: {
      suggestion: {
        layout: { headerRowIndex: 4, dataStartRowIndex: 5, footerRowCount: 1 },
      },
    },
  } satisfies Partial<PortfolioImportSessionPreviewResponse>;

  assert.deepEqual(
    getPortfolioImportInitialLayout(preview as PortfolioImportSessionPreviewResponse),
    { headerRowIndex: 4, dataStartRowIndex: 5, footerRowCount: 1 },
  );
});

test("uses column mapping layout when suggestion and confirmation are absent", () => {
  const preview = {
    columnMapping: {
      layout: { headerRowIndex: 1, dataStartRowIndex: 2 },
    },
  } satisfies Partial<PortfolioImportSessionPreviewResponse>;

  assert.deepEqual(
    getPortfolioImportInitialLayout(preview as PortfolioImportSessionPreviewResponse),
    { headerRowIndex: 1, dataStartRowIndex: 2 },
  );
});

test("falls back to default layout when preview omits layout", () => {
  assert.deepEqual(getPortfolioImportInitialLayout(undefined), {
    headerRowIndex: 0,
    dataStartRowIndex: 1,
  });
});

const suggestion = {
  columnMapping: { quantity: "Units" },
  derivedValues: { transactionType: "totalAmountSign" },
  fixedValues: { currency: "EUR" },
  transformations: { quantitySignIndicatesDirection: true },
} as const;

test.each([
  [
    "the confirmed mapping alone, so a suggested currency or direction never overrides its columns",
    { confirmed: { columnMapping: { currency: "Money", transactionType: "Side" } }, suggestion },
    { columnMapping: { currency: "Money", transactionType: "Side" }, derivedValues: undefined, fixedValues: undefined, transformations: undefined },
  ],
  ["the suggestion before anything is confirmed", { suggestion }, suggestion],
])("starts from %s", (_, columnMapping, expected) => {
  const preview = { columnMapping } as Partial<PortfolioImportSessionPreviewResponse> as PortfolioImportSessionPreviewResponse;

  assert.deepEqual(
    {
      columnMapping: getPortfolioImportInitialColumnMapping(preview),
      derivedValues: getPortfolioImportInitialDerivedValues(preview),
      fixedValues: getPortfolioImportInitialFixedValues(preview),
      transformations: getPortfolioImportInitialTransformations(preview),
    },
    expected,
  );
});
