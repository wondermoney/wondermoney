// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import BudgetPieChart from "./BudgetPieChart";
import type { BudgetRow } from "./BudgetTableNew";

// Every slice's tooltip at once, as Recharts would call the formatter on hover.
vi.mock("@/components/ui/charts", () => ({
  PieChartBase: ({
    data,
    tooltipFormatter,
    valueKey,
  }: {
    data: Record<string, unknown>[];
    tooltipFormatter: (value: unknown, name: unknown, item: { payload: unknown }) => ReactNode;
    valueKey: string;
  }) =>
    data.map((slice) => (
      <div key={String(slice.name)} data-testid={`tooltip-${String(slice.name)}`}>
        {tooltipFormatter(slice[valueKey], slice.chartKey, { payload: slice })}
      </div>
    )),
}));

afterEach(cleanup);

const row = (key: number, name: string, budgeted: number): BudgetRow => ({
  key,
  name,
  budgeted,
  icon: "cart",
  textColor: "",
  bgColor: "",
  isSystemCategory: false,
  subRows: [],
});

function renderChart(rows: BudgetRow[], locale = "en") {
  render(
    <NextIntlClientProvider locale={locale} messages={commonMessages}>
      <BudgetPieChart data={rows} />
    </NextIntlClientProvider>,
  );
}
const tooltip = (name: string) => screen.getByTestId(`tooltip-${name}`).textContent ?? "";

test("the tooltip shows a category's share to one decimal, as computed from the amounts", () => {
  renderChart([row(1, "Food", 134), row(2, "Travel", 862), row(3, "Gifts", 4)]);

  assert.match(tooltip("Food"), /€134\.00.*13\.4%$/);
  assert.match(tooltip("Travel"), /86\.2%$/);
  assert.match(tooltip("Gifts"), /0\.4%$/);
});

test("the share is written in the reader's number format", () => {
  renderChart([row(1, "Food", 134), row(2, "Travel", 866)], "pt");

  assert.match(tooltip("Food"), /13,4%$/);
});

test("a budget with no amounts yet shows no share instead of an error", () => {
  renderChart([row(1, "Food", 0)]);

  assert.match(tooltip("Food"), /0\.0%$/);
});
