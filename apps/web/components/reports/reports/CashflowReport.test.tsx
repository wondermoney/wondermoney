// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { CashflowPoint, CashflowTotals, ReportResponse } from "@/lib/api/reports/types";

import commonMessages from "../../../messages/en/common.json";
import reportsMessages from "../../../messages/en/reports.json";
import { CashflowReport } from "./CashflowReport";

const state = vi.hoisted(() => ({
  response: undefined as ReportResponse<CashflowPoint[], CashflowTotals> | undefined,
  period: { fromDate: "2026-07-01T00:00:00.000Z", toDate: "2026-07-31T23:59:59.000Z" },
  isPlaceholderData: false,
}));

vi.mock("@/lib/api/household/useHousehold", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/user/useProfile", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/reports/cashflow", () => ({
  default: () => ({
    data: state.response,
    error: null,
    isPending: false,
    isPlaceholderData: state.isPlaceholderData,
    refetch: () => {},
  }),
  getCashflow: vi.fn(),
}));
vi.mock("@/components/reports/filters/useReportFilters", () => ({
  useReportFilters: () => ({
    filters: state.period,
  }),
}));
// The chart itself is not under test, and Recharts needs layout jsdom lacks.
vi.mock("@/components/ui/charts", () => ({
  ComposedAreaBarChartBase: () => null,
  useChartFormatters: () => ({ formatChartMonth: (month: string) => month }),
}));

const messages = { ...commonMessages, ...reportsMessages };

const july: CashflowPoint = {
  month: "2026-07",
  income: 1000,
  expenses: 400,
  net: 600,
};

function respond(
  data: CashflowPoint[],
  unconvertedTransactions: number,
  currencyCode = "EUR",
  totals?: CashflowTotals,
): ReportResponse<CashflowPoint[], CashflowTotals> {
  return {
    completeness: {
      currencyCode,
      isComplete: unconvertedTransactions === 0,
      unconvertedTransactions,
    },
    data,
    totals,
    filters: {},
    generatedAt: "2026-08-01T00:00:00.000Z",
  };
}

function renderReport() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CashflowReport />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.response = undefined;
  state.period = { fromDate: "2026-07-01T00:00:00.000Z", toDate: "2026-07-31T23:59:59.000Z" };
  state.isPlaceholderData = false;
});

test("the cash flow report says how many transactions its totals leave out", () => {
  state.response = respond([july], 2);

  renderReport();

  const report = screen.getByTestId("cashflow-report");
  assert.match(
    within(report).getByRole("note").textContent ?? "",
    /2 transactions are left out/,
  );
});

test("a complete cash flow report shows no note", () => {
  state.response = respond([july], 0);

  renderReport();

  assert.equal(screen.queryByRole("note"), null);
});

test("an empty cash flow report does not advertise an average of zero", () => {
  state.response = respond([], 0);
  renderReport();
  assert.ok(!screen.queryByText(/average, last 3 months/i));
});

test("does not display the previous scope's totals while a new scope loads", () => {
  state.response = respond([july], 2);
  state.isPlaceholderData = true;
  renderReport();

  assert.equal(Boolean(screen.queryByText(/average, last 3 months/i)), false);
  assert.equal(Boolean(screen.queryByRole("note")), false);
});

test("explains both months cut short by the selected range", () => {
  state.period = {
    fromDate: new Date(2025, 3, 10).toISOString(),
    toDate: new Date(2025, 4, 20, 23, 59, 59, 999).toISOString(),
  };
  state.response = respond([
    { ...july, month: "2025-04-01T00:00:00.000Z" },
    { ...july, month: "2025-05-01T00:00:00.000Z" },
  ], 0);
  renderReport();

  assert.ok(screen.getByText(/^April falls only partly inside/));
  assert.ok(screen.getByText(/^May falls only partly inside/));
});

test("amounts carry the currency the report names, not the household's first account's", () => {
  // A dollar viewer in a household whose first account belongs to a member who keeps euros.
  state.response = respond([july], 0, "USD");

  renderReport();

  const text = screen.getByTestId("cashflow-report").textContent ?? "";
  assert.match(text, /\$/);
  assert.doesNotMatch(text, /€/);
});

test("opens with what the period left, in less out, across its months", () => {
  state.period = {
    fromDate: new Date(2025, 3, 1).toISOString(),
    toDate: new Date(2025, 4, 31, 23, 59, 59, 999).toISOString(),
  };
  state.response = respond([
    { ...july, month: "2025-04-01T00:00:00.000Z" },
    { month: "2025-05-01T00:00:00.000Z", income: 500, expenses: 800, net: -300 },
  ], 0);
  renderReport();

  const text = screen.getByTestId("cashflow-report").textContent ?? "";
  assert.match(text, /€300\.00/);
  assert.match(text, /Income€1,500\.00/);
  assert.match(text, /Expenses€1,200\.00/);
  assert.match(text, /Average, last 3 months€150\.00/);
});

test("states the totals the server worked out, unless a month they count is not shown", () => {
  const months = [
    { month: "2025-04-01T00:00:00.000Z", income: 100.04, expenses: 0.04, net: 100 },
    { month: "2025-05-01T00:00:00.000Z", income: 100.04, expenses: 0.01, net: 100.03 },
  ];
  const totals = { income: 200.09, expenses: 0.06, net: 200.04 };
  state.period = {
    fromDate: new Date(2025, 3, 1).toISOString(),
    toDate: new Date(2025, 4, 31, 23, 59, 59, 999).toISOString(),
  };
  state.response = respond(months, 0, "EUR", totals);
  renderReport();
  const text = () => screen.getByTestId("cashflow-report").textContent ?? "";
  assert.match(text(), /€200\.04.*Income€200\.09.*Expenses€0\.06/);

  cleanup();
  state.period = { ...state.period, fromDate: new Date(2025, 4, 1).toISOString() };
  renderReport();
  assert.match(text(), /Income€100\.04.*Expenses€0\.01/);
});
