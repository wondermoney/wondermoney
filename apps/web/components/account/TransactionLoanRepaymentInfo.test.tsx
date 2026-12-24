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
) {
  const transaction = {
    appuserCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -100,
    loanRepayment: {
      feeAmount: 1,
      interestAmount: 5,
      loanKey: 1,
      loanName: "Car",
      principalAmount: 94,
      spendingAmount: 6,
      ...repayment,
    },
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
