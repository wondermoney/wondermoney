// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, test, vi } from "vitest";

import type { ReportFilters, ReportResponse, SpendingByCategoryRow, SpendingByCategoryTotals } from "@/lib/api/reports/types";

import commonMessages from "../../../messages/en/common.json";
import reportsMessages from "../../../messages/en/reports.json";
import { SpendingByCategoryReport } from "./SpendingByCategoryReport";

const state = vi.hoisted(() => ({
  response: undefined as ReportResponse<SpendingByCategoryRow[], SpendingByCategoryTotals> | undefined,
  prior: undefined as ReportResponse<SpendingByCategoryRow[], SpendingByCategoryTotals> | undefined,
  dates: { fromDate: "2026-07-01T00:00:00.000Z", toDate: "2026-07-31T23:59:59.000Z" },
  request: vi.fn(),
}));

vi.mock("@/lib/api/reports/spendingByCategory", () => ({
  default: (filters: ReportFilters) => {
    state.request(filters);
    const data = filters.fromDate === state.dates.fromDate ? state.response : state.prior;
    return { data, isSuccess: !!data, error: null, isPending: false, refetch: () => {} };
  },
  getSpendingByCategory: vi.fn(),
}));
vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: { categories: [] } }),
}));
vi.mock("@/lib/api/user-preferences/useUserPreferences", () => ({
  default: () => ({ data: { previewFeatures: false } }),
}));
vi.mock("@/components/reports/filters/useReportFilters", () => ({
  useReportFilters: () => ({ filters: state.dates }),
}));
// The chart itself is not under test, and Recharts needs layout jsdom lacks.
vi.mock("@/components/ui/charts", () => ({ BarChartBase: () => null }));

const messages = { ...commonMessages, ...reportsMessages };
const defaultDates = state.dates;

const groceries: SpendingByCategoryRow = {
  categoryKey: "10",
  color: "#f3f3f3",
  name: "Groceries",
  parentKey: null,
  percentOfTotal: 100,
  totalAmount: 276,
  transactionCount: 2,
};

function respond(
  data: SpendingByCategoryRow[],
  unconvertedTransactions: number,
  currencyCode = "EUR",
): ReportResponse<SpendingByCategoryRow[], SpendingByCategoryTotals> {
  return {
    completeness: {
      currencyCode,
      isComplete: unconvertedTransactions === 0,
      unconvertedTransactions,
    },
    data,
    filters: {},
    generatedAt: "2026-08-01T00:00:00.000Z",
  };
}

function renderReport() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SpendingByCategoryReport />
    </NextIntlClientProvider>,
  );
}

const reportText = () =>
  screen.getByTestId("spending-by-category-report").textContent ?? "";

afterEach(() => {
  cleanup();
  state.response = undefined;
  state.prior = undefined;
  state.dates = defaultDates;
  state.request.mockClear();
});

test("the report says how many expenses its totals leave out", () => {
  state.response = respond([groceries], 1);

  renderReport();

  const report = screen.getByTestId("spending-by-category-report");
  assert.match(
    within(report).getByRole("note").textContent ?? "",
    /1 transaction is left out/,
  );
});

test("the note shows even when every expense was left out", () => {
  state.response = respond([], 3);

  renderReport();

  assert.match(
    screen.getByRole("note").textContent ?? "",
    /3 transactions are left out/,
  );
});

test("a complete report shows no note", () => {
  state.response = respond([groceries], 0);

  renderReport();

  assert.equal(screen.queryByRole("note"), null);
});

test("shows the amount but waits for a successful comparison before showing a trend", () => {
  state.response = respond([groceries], 0);
  const { rerender } = renderReport();
  assert.match(screen.getByRole("link", { name: /See the transactions behind this total/ }).textContent ?? "", /€276\.00/);
  assert.equal(screen.queryByText("vs. prior period"), null);

  state.prior = respond([{ ...groceries, totalAmount: 138 }], 0);
  rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SpendingByCategoryReport />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByLabelText("vs. prior period +100%"));
});

test("shows no trend when either period leaves out unconverted spending", () => {
  const prior = [{ ...groceries, totalAmount: 30 }];

  state.response = respond([groceries], 0);
  state.prior = respond(prior, 9);
  renderReport();
  assert.doesNotMatch(reportText(), /vs\. prior period/);
  cleanup();

  state.response = respond([groceries], 1);
  state.prior = respond(prior, 0);
  renderReport();
  assert.doesNotMatch(reportText(), /vs\. prior period/);
});

test("shows no trend between periods in different currencies", () => {
  state.response = respond([groceries], 0, "EUR");
  state.prior = respond([{ ...groceries, totalAmount: 30 }], 0, "USD");
  renderReport();
  assert.doesNotMatch(reportText(), /vs\. prior period/);
});

test("requests a separate whole day when the selected period is one day", () => {
  state.dates = {
    fromDate: new Date(2026, 2, 29).toISOString(),
    toDate: new Date(2026, 2, 29, 23, 59, 59, 999).toISOString(),
  };
  renderReport();

  assert.ok(state.request.mock.calls.some(([filters]) =>
    filters.fromDate === new Date(2026, 2, 28).toISOString() &&
    filters.toDate === new Date(2026, 2, 28, 23, 59, 59, 999).toISOString(),
  ));
});

test("the spending link uses the viewer's calendar after hydrating server markup", () => {
  state.response = respond([groceries], 0);
  const report = (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SpendingByCategoryReport />
    </NextIntlClientProvider>
  );
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(report);
  const viewer = {
    fromDate: "2026-06-30T23:00:00.000Z",
    toDate: "2026-07-31T22:59:59.999Z",
    timezone: "Europe/Lisbon",
  };
  state.dates = viewer;
  render(report, { container, hydrate: true });

  const link = screen.getByRole("link", { name: /See the transactions behind this total/ });
  const url = new URL(link.getAttribute("href") ?? "", "https://app.example");
  assert.equal(url.searchParams.get("fromDate"), viewer.fromDate);
  assert.equal(url.searchParams.get("toDate"), viewer.toDate);
  assert.equal(url.searchParams.get("timezone"), viewer.timezone);
});

test("the total opens the list of the money out it adds up", () => {
  state.response = respond([groceries], 0);

  renderReport();

  const link = screen.getByRole("link", {
    name: /See the transactions behind this total/,
  });
  const url = new URL(link.getAttribute("href") ?? "", "https://app.example");
  assert.match(url.pathname, /\/accounts\/transactions$/);
  assert.equal(url.searchParams.get("fromDate"), "2026-07-01T00:00:00.000Z");
  assert.equal(url.searchParams.get("toDate"), "2026-07-31T23:59:59.000Z");
  assert.equal(url.searchParams.get("statuses"), "BOOKED");
  assert.equal(url.searchParams.get("direction"), "out");
  assert.equal(url.searchParams.get("excludeTransfers"), "true");
  assert.equal(url.searchParams.get("excludeNonSpending"), "true");
});

test("amounts carry the currency the report names, not the household's first account's", () => {
  // A dollar viewer in a household whose first account belongs to a member who keeps euros.
  state.response = respond([groceries], 0, "USD");

  renderReport();

  const text = screen.getByTestId("spending-by-category-report").textContent ?? "";
  assert.match(text, /\$/);
  assert.doesNotMatch(text, /€/);
});

test("names spending without a category in the reader's language and lists the largest first", () => {
  state.response = respond([
    { ...groceries, categoryKey: "-1", name: "Uncategorized", totalAmount: 5 },
    groceries,
  ], 0);
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...messages, uncategorized: "Sem categoria" }}
    >
      <SpendingByCategoryReport />
    </NextIntlClientProvider>,
  );

  const rows = screen.getAllByRole("listitem");
  assert.match(rows[0]?.textContent ?? "", /276\.00/);
  assert.match(rows[1]?.textContent ?? "", /Sem categoria.*5\.00/);
});

test("states the total the server worked out from unrounded amounts", () => {
  state.response = {
    ...respond([{ ...groceries, totalAmount: 0.01 }], 0),
    totals: { totalAmount: 0.02 },
  };
  renderReport();
  assert.match(
    screen.getByRole("link", { name: /See the transactions behind this total/ }).textContent ?? "",
    /€0\.02/,
  );
});

test.each([
  { currency: "JPY", unit: 1, other: /Other.*¥3/ },
  { currency: "EUR", unit: 0.01, other: /Other.*€0\.03/ },
  { currency: "KWD", unit: 0.001, other: /Other.*0\.003/ },
])("adds the rest up in $currency before rounding", ({ currency, unit, other }) => {
  const rest = [1, 2].map((index) => ({
    ...groceries,
    categoryKey: `rest-${index}`,
    exactAmount: Number((1.4 * unit).toFixed(4)),
    totalAmount: unit,
  }));
  state.response = respond(
    [
      ...Array.from({ length: 12 }, (_, index) => ({ ...groceries, categoryKey: `top-${index}` })),
      ...rest,
    ],
    0,
    currency,
  );
  renderReport();
  assert.match(screen.getAllByRole("listitem")[12]?.textContent ?? "", other);
});

test("shows no Other when the rest rounds to nothing", () => {
  state.response = respond(
    [
      ...Array.from({ length: 12 }, (_, index) => ({ ...groceries, categoryKey: `top-${index}` })),
      { ...groceries, categoryKey: "rest", exactAmount: 0.004, totalAmount: 0 },
    ],
    0,
  );
  renderReport();
  assert.equal(screen.getAllByRole("listitem").length, 12);
});
