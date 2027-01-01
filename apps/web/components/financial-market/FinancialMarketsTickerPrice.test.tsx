// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import FinancialMarketsTickerPrice from "./FinancialMarketsTickerPrice";

const history = vi.hoisted(() =>
  vi.fn<() => { data?: { x: string; close: number }[]; isError?: boolean }>(() => ({ data: [] })),
);
vi.mock("@/lib/api/financial-markets/useTickerHistoryPrice", () => ({
  default: history,
}));
const companyInfo = vi.hoisted(() =>
  vi.fn<() => { data: { companyInformation: { currency: string } | null } }>(
    () => ({ data: { companyInformation: { currency: "USD" } } }),
  ),
);
vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: companyInfo,
}));
vi.mock("@/components/dashboard/TimeframeSelect", () => ({
  default: ({
    timeframes,
    setTimeframe,
  }: {
    timeframes: { label: string; value: string }[];
    setTimeframe: (value: string) => void;
  }) =>
    timeframes.map(({ label, value }) => (
      <button key={value} onClick={() => setTimeframe(value)}>
        {label}
      </button>
    )),
}));
vi.mock("@/components/ui/charts", () => ({
  AreaLineChartBase: () => <div data-testid="price-chart" />,
  niceTicks: () => [],
  pickDateAxisTicks: () => [],
  useChartFormatters: () => ({ formatChartDate: String }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  history.mockReset().mockReturnValue({ data: [] });
});

it("shows the unavailable message when the provider has no company profile", () => {
  companyInfo.mockReturnValueOnce({ data: { companyInformation: null } });
  history.mockReturnValue({ data: [{ x: "2026-09-10", close: 32 }] });
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerPrice ticker="ACME" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText(messages["market-data-unavailable"])).toBeTruthy();
  expect(screen.queryByTestId("price-chart")).toBeNull();
});

it("keeps the period selector usable when one price-history request fails", () => {
  history.mockReturnValue({ isError: true });
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerPrice ticker="ACME" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText(messages["market-data-unavailable"])).toBeTruthy();
  history.mockReturnValue({ data: [{ x: "2026-09-10", close: 32 }] });
  fireEvent.click(screen.getByRole("button", { name: messages["timeframe-1m"] }));
  expect(screen.getByTestId("price-chart")).toBeTruthy();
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
  expect(history).toHaveBeenLastCalledWith(
    "ACME",
    start,
    undefined,
    true,
    expect.anything(),
  );
});

it("replaces an empty chart with a message and keeps other timeframes accessible", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <FinancialMarketsTickerPrice ticker="ACME" />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByTestId("price-chart")).toBeNull();
  expect(screen.getByText(messages["market-data-unavailable"])).toBeTruthy();
  history.mockReturnValue({ data: [{ x: "2026-09-10", close: 32 }] });
  fireEvent.click(screen.getByRole("button", { name: messages["timeframe-1m"] }));
  expect(screen.getByTestId("price-chart")).toBeTruthy();
});
