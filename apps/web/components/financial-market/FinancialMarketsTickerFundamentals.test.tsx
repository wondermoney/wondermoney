// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import FinancialMarketsTickerFundamentals from "./FinancialMarketsTickerFundamentals";

vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: () => ({ data: { companyInformation: { currency: "JPY" } } }),
}));
vi.mock("@/lib/api/financial-markets/useTickerFundamentals", () => ({
  default: () => ({
    data: { fundamentals: { quote: { yearLow: 2150.5, yearHigh: 3250.5 } } },
  }),
}));
vi.mock("@/lib/api/financial-markets/useTickerPriceStatistics", () => ({
  default: () => ({}),
}));

afterEach(cleanup);

it("keeps the decimals of a share price in the 52-week range", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerFundamentals ticker="7203.TSE" />
    </NextIntlClientProvider>,
  );

  expect(
    screen.getByText(messages["52-week-range"]).parentElement?.textContent,
  ).toContain("¥2,150.5 – ¥3,250.5");
});
