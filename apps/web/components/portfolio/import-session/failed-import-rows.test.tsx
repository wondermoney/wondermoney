// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { PortfolioImportSessionPreviewResponse } from "@/lib/api/portfolio/importSessionTypes";

import enMessages from "../../../messages/en/common.json";
import esMessages from "../../../messages/es/common.json";
import ptMessages from "../../../messages/pt/common.json";
import { PortfolioImportPreviewStep } from "./PortfolioImportPreviewStep";
import { PortfolioImportTerminalStep } from "./PortfolioImportTerminalStep";

afterEach(cleanup);

const failedRow = {
  failureReason: "Insufficient quantity to sell",
  id: 707,
  raw: { Symbol: "AMD" },
  rowNumber: 7,
  status: "failed" as const,
};

function preview(
  overrides: Partial<PortfolioImportSessionPreviewResponse> = {},
  failed: (typeof failedRow)[] | null = [failedRow],
): PortfolioImportSessionPreviewResponse {
  return {
    assetGroups: [],
    importSessionId: 41,
    limits: { rowsPerBucket: 25 },
    portfolioId: 7,
    rows: {
      duplicate: [],
      ...(failed ? { failed } : {}),
      invalid: [],
      needsAssetReview: [],
      ready: [],
    },
    status: "partial",
    summary: {
      duplicateRows: 0,
      failedRows: failed?.length ?? 0,
      importedRows: 2,
      invalidRows: 0,
      needsAssetReviewRows: 0,
      readyRows: 0,
      skippedRows: 0,
      totalRows: 3,
    },
    ...overrides,
  } as PortfolioImportSessionPreviewResponse;
}

for (const { locale, messages } of [
  { locale: "en", messages: enMessages },
  { locale: "pt", messages: ptMessages },
  { locale: "es", messages: esMessages },
] as const) {
  test(`the finished import lists each failed row with its reason (${locale})`, async () => {
    const user = userEvent.setup();
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <PortfolioImportTerminalStep onClose={() => {}} preview={preview()} />
      </NextIntlClientProvider>,
    );

    await user.click(
      screen.getByRole("button", {
        name: new RegExp(messages["portfolio-import-details-failed"]),
      }),
    );

    assert.ok(screen.getByText("Insufficient quantity to sell"));
    assert.ok(screen.getByText("7"));
  });
}

test("the preview step lists failed rows with their reason", async () => {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PortfolioImportPreviewStep preview={preview()} />
    </NextIntlClientProvider>,
  );

  await user.click(
    screen.getByRole("button", {
      name: new RegExp(enMessages["portfolio-import-details-failed"]),
    }),
  );

  assert.ok(screen.getByText("Insufficient quantity to sell"));
});

test("a busy reader asks for another try without asking for a different file", () => {
  const base = preview({ status: "failed" }, []);
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PortfolioImportTerminalStep
        onClose={() => {}}
        preview={{ ...base, summary: { ...base.summary, failureClass: "rate_limited" } }}
      />
    </NextIntlClientProvider>,
  );

  assert.ok(screen.getByText(/try again later/i));
  assert.equal(screen.queryByText(/choose another file/i), null);
});

test("a wholly failed import still lists the rows that failed", async () => {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PortfolioImportTerminalStep
        onClose={() => {}}
        preview={preview({ status: "failed" })}
      />
    </NextIntlClientProvider>,
  );

  await user.click(
    screen.getByRole("button", {
      name: new RegExp(enMessages["portfolio-import-details-failed"]),
    }),
  );

  assert.ok(screen.getByText("Insufficient quantity to sell"));
});

test("no failed group when nothing failed, or when the API predates the bucket", () => {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PortfolioImportPreviewStep preview={preview({}, [])} />
      <PortfolioImportTerminalStep
        onClose={() => {}}
        preview={preview({}, null)}
      />
    </NextIntlClientProvider>,
  );

  assert.equal(
    screen.queryByText(enMessages["portfolio-import-details-failed"]),
    null,
  );
});

test("the preview says which kinds of row were left out as not trades, and how many", async () => {
  const user = userEvent.setup();
  const base = preview({}, []);
  render(
    <NextIntlClientProvider locale="pt" messages={ptMessages}>
      <PortfolioImportPreviewStep
        preview={{
          ...base,
          summary: {
            ...base.summary,
            skippedRowReasons: [
              { reason: "cash_movement", rows: 612 },
              { reason: "fee", rows: 3 },
              // A kind added to the API later is not shown as a raw code.
              { reason: "future_kind" as "fee", rows: 1 },
            ],
            skippedRows: 616,
          },
        }}
      />
    </NextIntlClientProvider>,
  );

  await user.click(
    screen.getByRole("button", {
      name: new RegExp(ptMessages["portfolio-import-details-not-trades"]),
    }),
  );

  assert.ok(screen.getByText(ptMessages["portfolio-import-not-trade-cash-movement"]));
  assert.ok(screen.getByText("612"));
  assert.ok(screen.getByText(ptMessages["portfolio-import-not-trade-fee"]));
  assert.equal(screen.queryByText("future_kind"), null);
});

test("no not-trades group when nothing was left out", () => {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PortfolioImportPreviewStep preview={preview({}, [])} />
    </NextIntlClientProvider>,
  );

  assert.equal(
    screen.queryByRole("button", {
      name: new RegExp(enMessages["portfolio-import-details-not-trades"]),
    }),
    null,
  );
});
