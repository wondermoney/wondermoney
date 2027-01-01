// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { PortfolioImportSessionPreviewResponse } from "@/lib/api/portfolio/importSessionTypes";

import messages from "../../../messages/en/common.json";
import { PortfolioImportConfirmStep } from "./PortfolioImportConfirmStep";

vi.mock("@/lib/api/api", () => ({ default: {} }));

afterEach(cleanup);

const m = messages as unknown as Record<string, string>;

function renderConfirm(
  confirmed: NonNullable<PortfolioImportSessionPreviewResponse["columnMapping"]>["confirmed"],
  preview: Partial<PortfolioImportSessionPreviewResponse> = {},
  summary: Partial<PortfolioImportSessionPreviewResponse["summary"]> = {},
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioImportConfirmStep
          importSessionId={11}
          onChooseAnotherFile={() => {}}
          onConfirmed={() => {}}
          preview={{
            assetGroups: [],
            columnMapping: { confirmed },
            importSessionId: 11,
            importType: "trades",
            limits: { rowsPerBucket: 25 },
            portfolioId: 7,
            rows: { duplicate: [], invalid: [], needsAssetReview: [], ready: [] },
            status: "ready_to_import",
            summary: {
              canConfirm: true, duplicateRows: 0, invalidRows: 0, needsAssetReviewRows: 0, readyRows: 30, skippedRows: 0, totalRows: 30,
              ...summary,
            },
            ...preview,
          }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** What stands beside a label in the summary. */
const valueOf = (labelKey: string) => screen.queryByText(m[labelKey])?.nextElementSibling?.textContent;

test("shows how many buys and sales will be imported, and a dividend only when there is one", () => {
  renderConfirm({}, {}, { readyTrades: { buys: 30, dividends: 0, sales: 0 } });
  assert.equal(valueOf("portfolio-import-summary-buys"), "30");
  assert.equal(valueOf("portfolio-import-summary-sales"), "0");
  assert.equal(valueOf("portfolio-import-summary-dividends"), undefined);
  cleanup();

  renderConfirm({}, {}, { readyTrades: { buys: 20, dividends: 3, sales: 7 } });
  assert.equal(valueOf("portfolio-import-summary-dividends"), "3");
});

test("shows no counts for an API that does not send them", () => {
  renderConfirm({ columnMapping: { transactionType: "Side" } });
  assert.equal(valueOf("portfolio-import-summary-ready"), "30");
  assert.equal(valueOf("portfolio-import-summary-buys"), undefined);
  // Such an API also leaves out a fixed type, which would decide before the column.
  assert.equal(valueOf("portfolio-import-column-transaction-type"), undefined);
});

test.each([
  ["every row a sale", { fixedValues: { transactionType: "SELL" as const } }, m["portfolio-import-column-use-fixed-sell"]],
  ["a column, before a sign", { columnMapping: { transactionType: "Side" }, derivedValues: { transactionType: "quantitySign" as const } }, "Side"],
  ["the sign the person chose", { derivedValues: { transactionType: "totalAmountSign" as const }, transformations: { negativeAmountMeansBuy: true } }, m["portfolio-import-column-derive-from-signed-amount"]],
  ["the suggested sign of the quantity", { transformations: { quantitySignIndicatesDirection: true } }, m["portfolio-import-column-derive-from-signed-quantity"]],
  ["the suggested sign of the total", { transformations: { negativeAmountMeansBuy: true } }, m["portfolio-import-column-derive-from-signed-amount"]],
  ["two signs an earlier release kept", { derivedValues: { transactionType: "totalAmountSign" as const }, transformations: { quantitySignIndicatesDirection: true } }, undefined],
  ["nothing known", {}, undefined],
])("names what tells buys from sales: %s", (_, confirmed, shown) => {
  renderConfirm(confirmed, {}, { readyTrades: { buys: 30, dividends: 0, sales: 0 } });
  expect(valueOf("portfolio-import-column-transaction-type")).toBe(shown);
  expect(valueOf("portfolio-import-column-currency")).toBeUndefined();
});

test("shows the currency used for every row, and no direction for a positions file", () => {
  renderConfirm({ fixedValues: { currency: "USD", transactionType: "BUY" } }, { importType: "positions" });
  assert.equal(valueOf("portfolio-import-column-currency"), "Use USD for all rows");
  assert.equal(valueOf("portfolio-import-column-transaction-type"), undefined);
});
