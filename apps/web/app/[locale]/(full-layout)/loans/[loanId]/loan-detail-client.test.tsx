// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";

import common from "../../../../../messages/en/common.json";
import messages from "../../../../../messages/en/loans.json";

const loan: LoanDetail = {
  annualInterestRateBps: 392,
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  loanKey: 5,
  name: "Home loan",
  openingBalanceDate: "2021-12-10T00:00:00.000Z",
  openingPrincipalBalance: 142_350,
  outstandingPrincipal: 142_030,
  regularPaymentAmount: 600,
  remainingTermMonthsEstimated: 446,
  securedAsset: null,
  status: "ACTIVE",
  termMonths: 360,
  type: "MORTGAGE",
};

const projection = vi.hoisted(() => ({
  state: {} as { data?: object; isFetched: boolean },
  read: vi.fn(),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({ viewer: false, canWrite: true, checking: false }),
}));

vi.mock("@/lib/api/loan/useLoanProjection", () => ({
  default: (...query: unknown[]) => {
    projection.read(...query);
    return projection.state;
  },
}));
vi.mock("@/lib/api/loan/useLoan", () => ({
  default: () => ({ data: { loan }, isLoading: false, isError: false }),
}));
vi.mock("@/lib/api/loan/useLoanRepayments", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/loan/useDeleteLoanRepayment", () => ({
  default: () => ({}),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/components/ui/Link", () => ({ Link: () => null }));
for (const section of [
  "LoanAdjustmentDialog",
  "LoanAdjustmentHistory",
  "LoanAmortizationPreview",
  "LoanAssumptionsCard",
  "LoanFormDrawer",
  "LoanPayoffSection",
  "LoanRateHistory",
  "LoanRepaymentsTable",
  "ReopenLoanDialog",
  "RepaymentCandidateDrawer",
])
  vi.doMock(`@/components/loan/${section}`, () => ({ default: () => null }));
const { default: LoanDetailClient } = await import("./loan-detail-client");

afterEach(cleanup);

const page = () => (
  <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
    <LoanDetailClient loanId="5" />
  </NextIntlClientProvider>
);
const warning = () => screen.queryByTestId("loan-payoff-beyond-contract");

it("waits for the projection before warning, and keeps quiet when a coming rate change brings the loan back in time", () => {
  projection.state = { isFetched: false };
  const view = render(page());
  expect(screen.getByText("Home loan")).toBeTruthy();
  expect(warning()).toBeNull();

  projection.state = {
    data: { projection: { aheadOrBehindMonths: -2 } },
    isFetched: true,
  };
  view.rerender(page());
  expect(warning()).toBeNull();
  // The payment alone, not the extra typed in the payoff section.
  expect(projection.read).toHaveBeenLastCalledWith(5, { extra: 0 });
});

it.each([
  ["puts the loan's end past its term", { projection: { aheadOrBehindMonths: -146 } }],
  ["can't be made", undefined],
])("warns once the projection %s", (_case, data) => {
  projection.state = { data, isFetched: true };
  render(page());
  expect(warning()?.textContent).toContain("446 months");
});
