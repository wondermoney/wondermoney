// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { buildHoldingPositionSummary } from "@/lib/portfolio/holding-detail-summary";

import deMessages from "../../messages/de/common.json";
import enMessages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import frMessages from "../../messages/fr/common.json";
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
  { locale: "fr", messages: frMessages },
  { locale: "de", messages: deMessages },
] as const;

/** French copy holds narrow no-break spaces, which a search would otherwise read as plain ones. */
const AS_WRITTEN = { collapseWhitespace: false } as const;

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

    const marked = screen.getAllByText(messages["holding-price-stale"], AS_WRITTEN);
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

    assert.ok(screen.getByText(messages["holding-price-stale"], AS_WRITTEN));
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

  assert.equal(screen.queryByText(enMessages["holding-price-stale"], AS_WRITTEN), null);
});

const unpriced = {
  ...holding,
  allocation: null,
  currentPrice: null,
  currentValue: null,
  financialAssetKey: 3,
  financialAssetSymbol: "NOPE",
  unrealizedGains: null,
  unrealizedGainsPercentage: null,
} as unknown as PortfolioHolding;

for (const { locale, messages } of locales) {
  test(`the holdings table says the symbol is not recognised, instead of waiting for a price, in ${locale}`, () => {
    renderIn(
      locale,
      messages,
      <PortfolioHoldingsTable
        transactions={[
          { ...unpriced, symbolUnrecognised: true },
          { ...unpriced, financialAssetKey: 4, financialAssetSymbol: "WAIT" },
        ]}
      />,
    );

    const marked = screen.getAllByText(messages["holding-symbol-unrecognised"], AS_WRITTEN);
    assert.equal(marked.length, 1);
    const row = marked[0].closest("tr");
    assert.ok(row?.textContent?.includes("NOPE"));
    assert.ok(
      row?.textContent?.includes(messages["holding-symbol-unrecognised-label"]),
    );
    assert.ok(
      !row?.textContent?.includes(messages["portfolio-holdings-price-pending"]),
    );
    // Nor does it wait for a value, gains or an allocation: those are a dash.
    for (const key of [
      "portfolio-holdings-value-pending",
      "portfolio-holdings-gains-pending",
      "portfolio-holdings-allocation-pending",
    ] as const) {
      assert.ok(!row?.textContent?.includes(messages[key]), key);
    }
    // A holding without the flag is still waiting for its price.
    const pending = screen.getByText(messages["portfolio-holdings-price-pending"], AS_WRITTEN);
    assert.ok(pending.closest("tr")?.textContent?.includes("WAIT"));
    assert.ok(screen.getByText(messages["portfolio-holdings-partial-note"], AS_WRITTEN));
  });

  test(`the "still need prices" note leaves out a holding whose symbol is not recognised, in ${locale}`, () => {
    renderIn(
      locale,
      messages,
      <PortfolioHoldingsTable
        transactions={[holding, { ...unpriced, symbolUnrecognised: true }]}
      />,
    );

    assert.ok(screen.getByText(messages["holding-symbol-unrecognised"], AS_WRITTEN));
    assert.equal(
      screen.queryByText(messages["portfolio-holdings-partial-note"], AS_WRITTEN),
      null,
    );
  });

  test(`the holding's missing price says the symbol is not recognised, in ${locale}`, () => {
    renderIn(
      locale,
      messages,
      <HoldingPositionMetrics
        summary={buildHoldingPositionSummary({
          ...unpriced,
          symbolUnrecognised: true,
        })}
      />,
    );

    assert.ok(screen.getByText(messages["holding-symbol-unrecognised"], AS_WRITTEN));
    assert.equal(screen.queryByText(messages["market-data-unavailable"], AS_WRITTEN), null);
  });
}

test("a missing price reads as pending when the API does not send the flag", () => {
  renderIn(
    "en",
    enMessages,
    <>
      <PortfolioHoldingsTable transactions={[unpriced]} />
      <HoldingPositionMetrics summary={buildHoldingPositionSummary(unpriced)} />
    </>,
  );

  assert.ok(screen.getByText(enMessages["portfolio-holdings-price-pending"], AS_WRITTEN));
  assert.ok(screen.getByText(enMessages["market-data-unavailable"], AS_WRITTEN));
  assert.equal(
    screen.queryByText(enMessages["holding-symbol-unrecognised"], AS_WRITTEN),
    null,
  );
});
