// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { ExplorerCompanyCards } from "./ExplorerCompanyCards";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, className }: { children: ReactNode; className: string }) => (
    <a href="#" className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api/financial-markets/useTickerQuote", () => ({
  default: () => ({
    data: { name: null, price: 190, changePercentage: 1, currency: "USD" },
    isPending: false,
  }),
}));
vi.mock("@/lib/api/financial-markets/useTickerHistoryPrice", () => ({
  default: () => ({
    data: {
      companyHistoricalPrice: {
        data: [
          { date: "2026-12-01", close: 180 },
          { date: "2026-12-02", close: 190 },
        ],
      },
    },
  }),
}));
vi.mock("@/components/ui/charts/area-line-chart-base", () => ({
  AreaLineChartBase: () => <svg data-testid="chart" />,
}));
vi.mock("../FinancialAssetLogo", () => ({ FinancialAssetLogo: () => null }));

afterEach(cleanup);

test("the chart comes after the card's text, in the flow, so it never sits under it", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ExplorerCompanyCards />
    </NextIntlClientProvider>,
  );

  const chart = screen.getAllByTestId("chart")[0]!;
  const card = chart.closest("a")!;
  const texts = [...card.querySelectorAll("h3, p")];
  assert.ok(texts.length >= 3);
  for (const text of texts) {
    assert.ok(
      text.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  }
  for (let box = chart.parentElement!; box !== card; box = box.parentElement!) {
    assert.ok(!box.classList.contains("absolute"));
  }
});
