// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { buildHoldingPositionSummary } from "@/lib/portfolio/holding-detail-summary";

import enMessages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import itMessages from "../../messages/it/common.json";
import ptMessages from "../../messages/pt/common.json";
import { HoldingPositionMetrics } from "./HoldingPositionMetrics";
import PortfolioHoldingsTable from "./PortfolioHoldingsTable";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/en/portfolio",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const locales = [
  { locale: "en", messages: enMessages },
  { locale: "pt", messages: ptMessages },
  { locale: "es", messages: esMessages },
  { locale: "it", messages: itMessages },
] as const;

const holding = {
  allocation: 100,
  averageBuyPrice: 100,
  currency: "EUR",
  currentPrice: 110,
  currentValue: 110,
  financialAssetKey: 1,
  financialAssetName: "Gone Corp",
  financialAssetSymbol: "GONE",
  financialAssetType: "Stock",
  quantity: 1,
  unrealizedGains: 10,
  unrealizedGainsPercentage: 10,
} as unknown as PortfolioHolding;

function renderIn(
  locale: string,
  messages: Record<string, unknown>,
  node: React.ReactNode,
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

for (const { locale, messages } of locales) {
  test(`the holdings table marks the price of only the holding whose symbol is unknown, in ${locale}`, () => {
    renderIn(
      locale,
      messages,
      <PortfolioHoldingsTable
        transactions={[
          { ...holding, priceStale: true },
          { ...holding, financialAssetKey: 2, financialAssetSymbol: "OTH" },
        ]}
      />,
    );

    const marked = screen.getAllByText(messages["holding-price-stale"]);
    assert.equal(marked.length, 1);
    assert.ok(marked[0].closest("tr")?.textContent?.includes("GONE"));
  });

  test(`the holding's price says it is the last one stored, in ${locale}`, () => {
    renderIn(
      locale,
      messages,
      <HoldingPositionMetrics
        summary={buildHoldingPositionSummary({ ...holding, priceStale: true })}
      />,
    );

    assert.ok(screen.getByText(messages["holding-price-stale"]));
  });
}

test("no stale-price hint when the API does not send the flag", () => {
  renderIn(
    "en",
    enMessages,
    <>
      <PortfolioHoldingsTable transactions={[holding]} />
      <HoldingPositionMetrics summary={buildHoldingPositionSummary(holding)} />
    </>,
  );

  assert.equal(screen.queryByText(enMessages["holding-price-stale"]), null);
});
