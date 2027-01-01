// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";

import commonMessages from "../../messages/en/common.json";
import loansMessages from "../../messages/en/loans.json";
import LoanPayoffSection from "./LoanPayoffSection";

const query = vi.hoisted(() => ({
  error: null as Error | null,
  awaitingExtra: false,
  refetch: vi.fn(),
}));

vi.mock("@/lib/api/loan/useLoanProjection", () => ({
  default: (_loanId: number, filters: { extra?: number }) => {
    if (query.error) {
      return {
        data: undefined,
        error: query.error,
        isError: true,
        isFetching: false,
        isLoading: false,
        refetch: query.refetch,
      };
    }
    const extra = filters.extra ?? 0;
    const isPlaceholderData = extra > 0 && query.awaitingExtra;
    const withExtra = extra > 0 && !isPlaceholderData;
    return {
      data: {
        projection: {
          aheadOrBehindMonths: withExtra ? 4 : 0,
          contractInterest: 100,
          contractMonths: 12,
          interestSaved: withExtra ? 40 : 0,
          months: withExtra ? 8 : 12,
          monthsSaved: withExtra ? 4 : 0,
          payoffDate: withExtra ? "2027-05-15" : "2027-09-15",
          paysOff: true,
          reason: null,
          series: Array.from({ length: withExtra ? 9 : 13 }, (_, month) => ({
            baselineBalance: 1000 - month * 80,
            date: new Date(Date.UTC(2026, month, 15)).toISOString(),
            month,
            withExtraBalance: withExtra ? 1000 - month * 120 : 1000 - month * 80,
          })),
          totalInterest: withExtra ? 60 : 100,
        },
      },
      error: null,
      isError: false,
      isFetching: isPlaceholderData,
      isLoading: false,
      isPlaceholderData,
    };
  },
}));

vi.mock("@/components/ui/charts", () => ({
  AreaLineChartBase: ({ data }: { data: object[] }) => (
    <div data-testid="payoff-chart" data-points={data.length} />
  ),
  useChartFormatters: () => ({
    formatCompactCurrency: (value: number) => String(value),
  }),
}));

const loan: LoanDetail = {
  annualInterestRateBps: 1200,
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  loanKey: 7,
  name: "Car loan",
  openingBalanceDate: "2026-01-01",
  openingPrincipalBalance: 1_000,
  originalPrincipal: 1_000,
  outstandingPrincipal: 1_000,
  securedAsset: null,
  status: "ACTIVE",
  type: "AUTO_LOAN",
};

function renderSection() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ...commonMessages, ...loansMessages }}>
      <LoanPayoffSection loan={loan} />
    </NextIntlClientProvider>,
  );
}

// A date shows its year only when that is not the running one.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T10:00:00Z"), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  query.error = null;
  query.awaitingExtra = false;
  query.refetch.mockClear();
});

describe("LoanPayoffSection", () => {
  it("hides the old payoff date and chart while a new payment amount is being calculated", async () => {
    query.awaitingExtra = true;
    renderSection();
    expect(screen.getByText("Sep 15, 2027")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "100" },
    });

    await waitFor(() => expect(Boolean(screen.queryByText("Sep 15, 2027"))).toBe(false));
    expect(screen.queryByTestId("payoff-chart")).toBeNull();
  });

  it("shows the contract-only payoff and the baseline balance line", () => {
    renderSection();

    expect(screen.getByText("Payoff projection")).toBeTruthy();
    expect(screen.getByText("Sep 15, 2027")).toBeTruthy();
    expect(screen.getByTestId("payoff-chart").getAttribute("data-points")).toBe("13");
  });

  it("updates the payoff, months saved and interest saved as the user types an extra", async () => {
    renderSection();

    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "100" },
    });

    await waitFor(() =>
      expect(screen.getByText("May 15, 2027")).toBeTruthy(),
    );
    expect(screen.getByText("4 months")).toBeTruthy();
    expect(screen.getByText("40.00")).toBeTruthy();
    expect(screen.getByTestId("payoff-chart").getAttribute("data-points")).toBe(
      "9",
    );
  });

  it("can retry a failed projection while keeping the entered extra payment", async () => {
    query.error = new Error("Offline");
    renderSection();
    const extra = screen.getByLabelText<HTMLInputElement>(
      "Extra monthly payment",
    );
    fireEvent.change(extra, { target: { value: "25" } });

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: commonMessages["try-again"] }));

    expect(query.refetch).toHaveBeenCalledOnce();
    expect(extra.value).toBe("25");
  });

  it("explains an invalid extra payment without passing off the contract result as its projection", () => {
    renderSection();
    const extra = screen.getByLabelText("Extra monthly payment");
    fireEvent.change(extra, { target: { value: "-100" } });

    expect(screen.getByRole("alert").textContent).toBe(commonMessages["invalid-amount"]);
    expect(screen.queryByTestId("payoff-chart")).toBeNull();

    fireEvent.change(extra, { target: { value: "" } });
    expect(screen.getByText("Sep 15, 2027")).toBeTruthy();
  });
});
