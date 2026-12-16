// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import FinancialMarketsTickerPrice from "./FinancialMarketsTickerPrice";

const history = vi.hoisted(() => vi.fn(() => ({ data: [] })));
vi.mock("@/lib/api/financial-markets/useTickerHistoryPrice", () => ({ default: history }));
vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: () => ({ data: { companyInformation: { currency: "USD" } } }),
}));
vi.mock("@/components/ui/charts", () => ({
  AreaLineChartBase: () => null,
  useChartFormatters: () => ({ formatChartDate: String }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  history.mockClear();
});

it.each([
  [new Date(2027, 0, 2, 12), "2027-01-01"],
  [new Date(2028, 10, 4, 12), "2028-01-01"],
])("starts year-to-date history on January 1 for %s", (now, start) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerPrice ticker="ACME" />
    </NextIntlClientProvider>,
  );
  expect(history).toHaveBeenLastCalledWith("ACME", start, undefined, true, expect.anything());
});
