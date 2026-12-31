// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { ReportResponse, SankeyData, SankeyTotals } from "@/lib/api/reports/types";

import commonMessages from "../../../messages/en/common.json";
import reportsMessages from "../../../messages/en/reports.json";
import ptCategories from "../../../messages/pt/categories.json";
import ptCommon from "../../../messages/pt/common.json";
import ptReports from "../../../messages/pt/reports.json";
import { SankeyReport } from "./SankeyReport";

const state = vi.hoisted(() => ({
  response: undefined as ReportResponse<SankeyData, SankeyTotals> | undefined,
  chartCurrency: undefined as string | undefined,
  chartTotal: undefined as number | undefined,
  chartLabels: [] as string[],
}));

vi.mock("@/lib/api/reports/sankey", () => ({
  default: () => ({
    data: state.response,
    error: null,
    isPending: false,
    refetch: () => {},
  }),
  getSankey: vi.fn(),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] } }),
}));
// The household's first account belongs to a member who keeps euros.
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: {
      accounts: [
        {
          accountKey: 1,
          accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
          currencyKey: { code: "EUR" },
          name: "Joint",
        },
      ],
    },
  }),
}));
vi.mock("@/components/reports/filters/useReportFilters", () => ({
  useReportFilters: () => ({
    filters: {
      fromDate: "2026-07-01T00:00:00.000Z",
      toDate: "2026-07-31T23:59:59.000Z",
    },
  }),
}));
// The chart itself is not under test, and its layout needs a real DOM.
vi.mock("@/components/reports/sankey/SankeyChart", () => ({
  SankeyChart: ({
    currencyKey,
    data,
    total,
  }: {
    currencyKey?: string;
    data: SankeyData;
    total?: number;
  }) => {
    state.chartLabels = data.nodes.map((node) => node.label);
    state.chartCurrency = currencyKey;
    state.chartTotal = total;
    return null;
  },
}));

const messages = { ...commonMessages, ...reportsMessages };

const salaryToGroceries: SankeyData = {
  nodes: [
    { id: "income-1", label: "Salary", kind: "income" },
    { id: "expense-2", label: "Groceries", kind: "expense" },
  ],
  links: [{ source: "income-1", target: "expense-2", value: 120 }],
};

function respond(
  data: SankeyData,
  unconvertedTransactions: number,
  currencyCode = "EUR",
): ReportResponse<SankeyData, SankeyTotals> {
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
      <SankeyReport />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.response = undefined;
  state.chartCurrency = undefined;
  state.chartTotal = undefined;
});

test("the Sankey report says how many transactions its flows leave out", () => {
  state.response = respond(salaryToGroceries, 1);

  renderReport();

  const report = screen.getByTestId("sankey-report");
  assert.match(
    within(report).getByRole("note").textContent ?? "",
    /1 transaction is left out/,
  );
});

test("a complete Sankey report shows no note", () => {
  state.response = respond(salaryToGroceries, 0);

  renderReport();

  assert.equal(screen.queryByRole("note"), null);
});

test("the flows carry the currency the report names, not the household's first account's", () => {
  state.response = respond(salaryToGroceries, 0, "USD");

  renderReport();

  assert.equal(state.chartCurrency, "USD");
});

test("the chart reads out the spending the server worked out from unrounded amounts", () => {
  state.response = { ...respond(salaryToGroceries, 0), totals: { expenses: 120.01, income: 200 } };

  renderReport();

  assert.equal(state.chartTotal, 120.01);
});

test("the chart reads out spending even when the period has no income", () => {
  const spending: SankeyData = {
    nodes: [
      { id: "expense-2", label: "Rent", kind: "expense" },
      { id: "account-3", label: "Main", kind: "account" },
    ],
    links: [{ source: "expense-2", target: "account-3", value: 800 }],
  };
  state.response = { ...respond(spending, 0), totals: { expenses: 800.01, income: 0 } };

  renderReport();

  assert.equal(state.chartTotal, 800.01);
});

// "Food" is also a built-in category: the API says which of the two this is (#1916).
for (const [kind, isSystemCategory, shown] of [
  ["a person's own", false, "Food"],
  ["the built-in", true, "Alimentação"],
  ["an older server's", undefined, "Alimentação"],
] as const) {
  test(`names ${kind} category in the flows`, () => {
    state.response = respond(
      {
        nodes: [
          { id: "income-1", label: "Food", kind: "income", isSystemCategory },
          { id: "expense-2", label: "Food", kind: "expense", isSystemCategory },
        ],
        links: [{ source: "income-1", target: "expense-2", value: 120 }],
      },
      0,
    );
    render(
      <NextIntlClientProvider
        locale="pt"
        messages={{ ...ptCommon, ...ptCategories, ...ptReports } as never}
      >
        <SankeyReport />
      </NextIntlClientProvider>,
    );

    assert.deepEqual(state.chartLabels, [shown, shown]);
  });
}

test("names the flows the API folds together in the reader's language", () => {
  state.response = respond(
    {
      nodes: [
        { id: "income-1", label: "Salary", kind: "income" },
        { id: "__other_expense", label: "Other", kind: "expense" },
        { id: "__other_account", label: "Other", kind: "account" },
      ],
      links: [
        { source: "income-1", target: "__other_expense", value: 120 },
        { source: "__other_expense", target: "__other_account", value: 120 },
      ],
    },
    0,
  );
  render(
    <NextIntlClientProvider
      locale="pt"
      messages={{ ...ptCommon, ...ptCategories, ...ptReports } as never}
    >
      <SankeyReport />
    </NextIntlClientProvider>,
  );

  const other = ptReports.reports.common.other;
  assert.notEqual(other, "Other");
  assert.deepEqual(state.chartLabels.slice(1), [other, other]);
});
