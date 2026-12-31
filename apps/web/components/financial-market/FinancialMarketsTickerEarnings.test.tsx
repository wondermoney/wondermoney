// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import type { TickerEarningsResponse } from "@/lib/api/financial-markets/useTickerEarnings";

import messages from "../../messages/en/common.json";
import FinancialMarketsTickerEarnings from "./FinancialMarketsTickerEarnings";

const fixture = vi.hoisted(() => ({
  date: "2026-10-10",
  periodEnd: undefined as string | undefined,
  currency: "USD",
}));

vi.mock("@/lib/api/financial-markets/useTickerEarnings", () => ({
  default: (
    _ticker: string,
    options: { select: (data: TickerEarningsResponse) => unknown },
  ) => ({
    data: options.select({
      currency: fixture.currency,
      companyEarnings: [
        {
          periodEnd: fixture.periodEnd,
          date: fixture.date,
          symbol: "ACME",
          epsActual: null,
          epsEstimated: 0,
          revenueActual: null,
          revenueEstimated: null,
          lastUpdated: "",
        },
      ],
    }),
  }),
}));

vi.mock("@/lib/utils/useFormatCurrency", () => ({
  useFormatCurrency: () => (value: number, currency: string) =>
    `${currency} ${value.toFixed(2)}`,
}));

vi.mock("@/components/ui/charts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ScatterChartBase: ({
    data,
    tooltipContent,
  }: {
    data: { date: string; actual?: number; expected?: number }[];
    tooltipContent: (props: {
      active: boolean;
      payload: { payload: object }[];
    }) => ReactNode;
  }) =>
    tooltipContent({
      active: true,
      payload: [{ payload: data[0]! }],
    }),
}));

afterEach(() => {
  cleanup();
  fixture.date = "2026-10-10";
  fixture.periodEnd = undefined;
  fixture.currency = "USD";
});

test("distinguishes a missing EPS figure from a reported zero in the tooltip", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerEarnings ticker="ACME" />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByText(messages.unavailable)).toBeTruthy();
  expect(screen.getAllByText("USD 0.00")).toHaveLength(1);
});

test("uses the supplied period end and reporting currency for delayed announcements", () => {
  fixture.periodEnd = "2026-06-30";
  fixture.currency = "EUR";
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerEarnings ticker="ACME" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("Q2 26")).toBeTruthy();
  expect(screen.getByText("EUR 0.00")).toBeTruthy();
});

test("a report on the first day of a quarter uses the same quarter west of UTC", () => {
  const originalTimezone = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    fixture.date = "2026-04-01";
    expect(new Date("2026-04-01").getDate()).toBe(31);
    render(
      <NextIntlClientProvider
        locale="en"
        messages={messages}
        timeZone="America/Los_Angeles"
      >
        <FinancialMarketsTickerEarnings ticker="ACME" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Q1 26")).toBeTruthy();
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});
