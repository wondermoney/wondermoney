// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import deMessages from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import frMessages from "../../messages/fr/common.json";
import FinancialMarketsTickerFundamentals from "./FinancialMarketsTickerFundamentals";

vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: () => ({ data: { companyInformation: { beta: 1.085, currency: "JPY" } } }),
}));
vi.mock("@/lib/api/financial-markets/useTickerFundamentals", () => ({
  default: () => ({
    data: {
      fundamentals: {
        metrics: { peTtm: 28.5 },
        quote: {
          marketCap: 4_869_931_925_504,
          yearLow: 2150.5,
          yearHigh: 3250.5,
        },
      },
    },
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

it.each([
  ["fr", frMessages],
  ["de", deMessages],
])("writes the price/earnings ratio in the app's language (%s)", (locale, messages) => {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <FinancialMarketsTickerFundamentals ticker="7203.TSE" />
    </NextIntlClientProvider>,
  );

  expect(
    screen.getByText(messages["pe-ttm"]).parentElement?.textContent,
  ).toContain("28,50");
});

it.each([
  ["en", messages, "4.9T", "1.09"],
  ["de", deMessages, "4,9\u00a0Bio.", "1,09"],
])("keeps the market cap short and the beta in the app's language (%s)", (locale, messages, marketCap, beta) => {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <FinancialMarketsTickerFundamentals ticker="7203.TSE" />
    </NextIntlClientProvider>,
  );

  const row = (label: string) =>
    screen.getByText(label).parentElement?.textContent;
  expect(row(messages["market-cap"])).toContain(marketCap);
  expect(row(messages["beta-5y-monthly"])).toContain(beta);
});
