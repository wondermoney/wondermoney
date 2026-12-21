// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";

import common from "../../messages/en/common.json";
import loans from "../../messages/en/loans.json";
import LoanRepaymentsTable from "./LoanRepaymentsTable";

afterEach(cleanup);

test("a failed ledger request offers retry instead of showing an empty repayment history", async () => {
  const retry = vi.fn();
  const loan: LoanDetail = {
    currency: { code: "EUR", currencyKey: 151 },
    includeInNetWorth: true,
    loanKey: 5,
    name: "Home loan",
    openingBalanceDate: "2026-01-15",
    openingPrincipalBalance: 200_000,
    outstandingPrincipal: 180_000,
    securedAsset: null,
    status: "ACTIVE",
    type: "MORTGAGE",
  };
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...common, ...loans }}
      timeZone="UTC"
    >
      <LoanRepaymentsTable
        loan={loan}
        repayments={[]}
        error={new Error("Offline")}
        onRetry={retry}
        onEditRepayment={vi.fn()}
        onRemoveRepayment={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  expect(
    screen.queryAllByText(loans.loans.detail.repayments.empty),
  ).toHaveLength(0);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: common["try-again"] }));
  expect(retry).toHaveBeenCalledOnce();
});
