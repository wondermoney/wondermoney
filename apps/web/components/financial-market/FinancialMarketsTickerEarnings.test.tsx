// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import FinancialMarketsTickerEarnings from "./FinancialMarketsTickerEarnings";

vi.mock("@/lib/api/financial-markets/useTickerEarnings", () => ({
  default: () => ({
    data: {
      companyEarnings: [{ date: "Q3 26", epsActual: null, epsEstimated: 0 }],
    },
  }),
}));

vi.mock("@/lib/utils/useFormatCurrency", () => ({
  useFormatCurrency: () => (value: number, currency: string) =>
    `${currency} ${value.toFixed(2)}`,
}));

vi.mock("@/components/ui/charts", () => ({
  ScatterChartBase: ({
    data,
    tooltipContent,
  }: {
    data: { date: string; actual?: number; expected?: number }[];
    tooltipContent: (props: {
      active: boolean;
      label: string;
      payload: { payload: object }[];
    }) => ReactNode;
  }) =>
    tooltipContent({
      active: true,
      label: data[0]!.date,
      payload: [{ payload: data[0]! }],
    }),
}));

afterEach(cleanup);

test("distinguishes a missing EPS figure from a reported zero in the tooltip", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerEarnings ticker="ACME" />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByText(messages.unavailable)).toBeTruthy();
  expect(screen.getAllByText("USD 0.00")).toHaveLength(1);
});
