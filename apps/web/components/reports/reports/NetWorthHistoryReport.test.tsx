// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import commonMessages from "../../../messages/en/common.json";
import reportsMessages from "../../../messages/en/reports.json";
import { NetWorthHistoryReport } from "./NetWorthHistoryReport";

const state = vi.hoisted(() => ({
  points: [] as { date: string; netWorth: number; breakdown: { assets: number; liabilities: number } }[],
}));

vi.mock("@/lib/api/reports/netWorthHistory", () => ({
  default: () => ({ data: { data: state.points }, isPending: false }),
  getNetWorthHistory: vi.fn(),
}));
vi.mock("@/components/reports/filters/useReportFilters", () => ({
  useReportFilters: () => ({ filters: {} }),
}));
vi.mock("@/components/reports/ReportsCurrencyContext", () => ({
  useReportsCurrency: () => ({ currencyKey: "EUR", locale: "en" }),
}));
vi.mock("@/components/ui/charts/area-line-chart-base", () => ({ AreaLineChartBase: () => null }));

afterEach(cleanup);

const june = { date: "2026-06-01T00:00:00.000Z", netWorth: 0, breakdown: { assets: 50, liabilities: 50 } };
const july = { date: "2026-07-01T00:00:00.000Z", netWorth: 100, breakdown: { assets: 150, liabilities: 50 } };

function renderReport() {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...commonMessages, ...reportsMessages }}>
      <NetWorthHistoryReport />
    </NextIntlClientProvider>,
  );
}

test("withholds the trend when there is only one monthly value", () => {
  state.points = [july];
  renderReport();

  expect(screen.queryByLabelText(reportsMessages.reports.trend.flat)).toBeNull();
  expect(screen.getByText(reportsMessages.reports.reports.netWorthHistory.assets)).toBeTruthy();
});

test("shows the direction when starting from zero without inventing a percentage", () => {
  state.points = [june, july];
  renderReport();

  expect(screen.getByLabelText(reportsMessages.reports.trend.up)).toBeTruthy();
  expect(screen.queryByText(/%/)).toBeNull();
});
