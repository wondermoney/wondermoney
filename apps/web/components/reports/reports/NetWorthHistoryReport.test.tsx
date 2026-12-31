// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { NetWorthPoint, ReportResponse } from "@/lib/api/reports/types";

import commonMessages from "../../../messages/en/common.json";
import reportsMessages from "../../../messages/en/reports.json";
import { NetWorthHistoryReport } from "./NetWorthHistoryReport";

const state = vi.hoisted(() => ({
  response: undefined as ReportResponse<NetWorthPoint[]> | undefined,
  yFormatter: undefined as ((value: number) => string) | undefined,
  yAxisWidth: undefined as number | "auto" | undefined,
}));

vi.mock("@/lib/api/reports/netWorthHistory", () => ({
  default: () => ({
    data: state.response,
    error: null,
    isPending: false,
    refetch: () => {},
  }),
  getNetWorthHistory: vi.fn(),
}));
vi.mock("@/components/reports/filters/useReportFilters", () => ({
  useReportFilters: () => ({
    filters: {
      fromDate: "2025-11-01T00:00:00.000Z",
      toDate: "2026-10-31T23:59:59.000Z",
    },
  }),
}));
// The household's first account belongs to a member who keeps euros.
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: {
      accounts: [
        {
          accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
          currencyKey: { code: "EUR" },
        },
      ],
    },
  }),
}));
// The chart itself is not under test, and Recharts needs layout jsdom lacks.
vi.mock("@/components/ui/charts/area-line-chart-base", () => ({
  AreaLineChartBase: ({
    yFormatter,
    yAxisWidth,
  }: {
    yFormatter: (value: number) => string;
    yAxisWidth?: number | "auto";
  }) => {
    state.yFormatter = yFormatter;
    state.yAxisWidth = yAxisWidth;
    return null;
  },
}));

const messages = { ...commonMessages, ...reportsMessages };

const points: NetWorthPoint[] = [
  {
    date: "2026-09-01T00:00:00.000Z",
    netWorth: 1000,
    breakdown: { assets: 1200, liabilities: 200 },
  },
  {
    date: "2026-10-01T00:00:00.000Z",
    netWorth: 1500,
    breakdown: { assets: 1700, liabilities: 200 },
  },
];

function renderReport() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NetWorthHistoryReport />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.response = undefined;
  state.yFormatter = undefined;
});

test("amounts carry the currency the report names, not the household's first account's", () => {
  // The viewer keeps dollars, and the API answers in them.
  state.response = {
    currencyCode: "USD",
    data: points,
    filters: {},
    generatedAt: "2026-11-01T00:00:00.000Z",
  };

  renderReport();

  const text = screen.getByTestId("net-worth-history-report").textContent ?? "";
  assert.match(text, /\$1,700/);
  assert.doesNotMatch(text, /€/);
  assert.equal(state.yFormatter?.(1500), "$1.5K");
  // The default width cuts the start off "1,05 Mio. CHF".
  assert.equal(state.yAxisWidth, "auto");
});

test("an answer that names no currency says the currency is unknown rather than guessing one", () => {
  state.response = {
    data: points,
    filters: {},
    generatedAt: "2026-11-01T00:00:00.000Z",
  };

  renderReport();

  const text = screen.getByTestId("net-worth-history-report").textContent ?? "";
  assert.match(text, new RegExp(reportsMessages.reports.common.currencyUnknown));
  assert.doesNotMatch(text, /€|\$/);
  // The chart's axis shows the plain figure, never the formatter's euro default.
  assert.equal(state.yFormatter?.(1500), "1.5K");
});

const june: NetWorthPoint = { date: "2026-06-01T00:00:00.000Z", netWorth: 0, breakdown: { assets: 50, liabilities: 50 } };
const july: NetWorthPoint = { date: "2026-07-01T00:00:00.000Z", netWorth: 100, breakdown: { assets: 150, liabilities: 50 } };

function respondWith(data: NetWorthPoint[]): ReportResponse<NetWorthPoint[]> {
  return { currencyCode: "EUR", data, filters: {}, generatedAt: "2026-08-01T00:00:00.000Z" };
}

test("withholds the trend when there is only one monthly value", () => {
  state.response = respondWith([july]);
  renderReport();

  expect(screen.queryByLabelText(reportsMessages.reports.trend.flat)).toBeNull();
  expect(screen.getByText(reportsMessages.reports.reports.netWorthHistory.assets)).toBeTruthy();
});

test("shows the direction when starting from zero without inventing a percentage", () => {
  state.response = respondWith([june, july]);
  renderReport();

  expect(screen.getByLabelText(reportsMessages.reports.trend.up)).toBeTruthy();
  expect(screen.queryByText(/%/)).toBeNull();
});

test("withholds the trend across a month the report has no value for", () => {
  const april: NetWorthPoint = { ...july, date: "2026-04-01T00:00:00.000Z", netWorth: 1000 };
  state.response = respondWith([april, { ...july, netWorth: 1600 }]);
  renderReport();

  expect(screen.queryByLabelText(/60%/)).toBeNull();
  expect(screen.queryByText(reportsMessages.reports.trend.up)).toBeNull();
});

test("compares January with the December before it", () => {
  const december: NetWorthPoint = { ...july, date: "2025-12-01T00:00:00.000Z", netWorth: 1000 };
  const january: NetWorthPoint = { ...july, date: "2026-01-01T00:00:00.000Z", netWorth: 1600 };
  state.response = respondWith([december, january]);
  renderReport();

  expect(screen.getByLabelText(`${reportsMessages.reports.trend.up} +60%`)).toBeTruthy();
});

test("names a month known only in part, and withholds the change into and out of it", () => {
  const august: NetWorthPoint = { ...july, date: "2026-08-01T00:00:00.000Z", netWorth: 20100 };
  const whole = { isComplete: true };
  const partial = { isComplete: false };

  for (const data of [
    [{ ...june, ...whole }, { ...july, ...partial }],
    [{ ...july, ...partial }, { ...august, ...whole }],
  ]) {
    state.response = respondWith(data);
    renderReport();
    expect(screen.getByRole("note").textContent).toMatch(/^Incomplete: Jul 2026\./);
    expect(screen.queryByLabelText(reportsMessages.reports.trend.up)).toBeNull();
    expect(screen.queryByLabelText(/%/)).toBeNull();
    cleanup();
  }
});

test("a total of which nothing is known is a dash, not zero", () => {
  state.response = respondWith([
    {
      ...july,
      isComplete: false,
      breakdown: { assets: 0, liabilities: 50 },
      unknownTotals: ["assets"],
    },
  ]);
  renderReport();

  const figure = (label: string) =>
    screen.getByText(label).nextElementSibling?.textContent;
  const { assets, liabilities } = reportsMessages.reports.reports.netWorthHistory;
  assert.equal(figure(assets), "—");
  assert.equal(figure(liabilities), "€50.00");
});
