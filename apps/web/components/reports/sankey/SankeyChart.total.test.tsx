// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import reportsMessages from "../../../messages/en/reports.json";
import { SankeyChart } from "./SankeyChart";

const data = {
  nodes: [
    { id: "salary", label: "Salary", kind: "income" as const },
    { id: "rent", label: "Rent", kind: "expense" as const },
    { id: "main", label: "Main account", kind: "account" as const },
  ],
  links: [
    { source: "salary", target: "rent", value: 1200 },
    { source: "rent", target: "main", value: 1200 },
  ],
};

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(cleanup);

test.each([
  { name: "the total it is given", total: 1200.01, read: "€1,200.01" },
  { name: "each flow once without one", total: undefined, read: "€1,200.00" },
])("reads out $name", ({ total, read }) => {
  render(
    <NextIntlClientProvider locale="en" messages={reportsMessages}>
      <SankeyChart data={data} locale="en" currencyKey="EUR" total={total} />
    </NextIntlClientProvider>,
  );

  const labels = screen
    .getAllByRole("img", { hidden: true })
    .map((image) => image.getAttribute("aria-label"));
  assert.ok(labels.includes(`Sankey chart showing total cash flow of ${read}`), labels.join());
});
