// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import enCommon from "../../messages/en/common.json";
import { TransactionLoanRepaymentInfo } from "./TransactionLoanRepaymentInfo";

afterEach(cleanup);

async function openDetails(
  repayment: Partial<NonNullable<Transaction["loanRepayment"]>>,
  row: Partial<Transaction> = {},
) {
  const transaction = {
    appuserCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -100,
    settlementAmount: -100,
    settlementCurrencyKey: { code: "EUR" },
    loanRepayment: {
      feeAmount: 1,
      interestAmount: 5,
      loanKey: 1,
      loanName: "Car",
      principalAmount: 94,
      spendingAmount: 6,
      ...repayment,
    },
    ...row,
  } as Transaction;
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <TransactionLoanRepaymentInfo transaction={transaction} />
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole("button"));
  return (await screen.findByRole("tooltip")).textContent;
}

it("names the viewer's own loan", async () => {
  expect(await openDetails({ loanNameHidden: false })).toContain("Car");
});

it("shows the split without a name when the loan is another member's", async () => {
  const text = await openDetails({
    loanName: "server label",
    loanNameHidden: true,
  });
  expect(text).not.toContain("server label");
  expect(text).toMatch(/6\.00.*100\.00/);
});

it("shows a paused payment no rate converts in its own currency", async () => {
  const text = await openDetails(
    { paused: true, spendingAmount: 0 },
    {
      appuserSettlementAmount: null,
      fxStatus: "missing",
      settlementAmount: -700,
      settlementCurrencyKey: { code: "USD" },
    },
  );
  expect(text).toMatch(/\$700\.00.*\$700\.00/);
  expect(text).not.toContain("€");
});
