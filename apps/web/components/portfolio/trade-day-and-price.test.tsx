// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { PortfolioTransaction } from "@/lib/api/portfolio/portfolioTransactionTypes";
import usePortfolioHoldingLots from "@/lib/api/portfolio/usePortfolioHoldingLots";
import useRealizedGains from "@/lib/api/portfolio/useRealizedGains";
import { formatCurrencyForLocale } from "@/lib/utils/formatCurrency";

import enMessages from "../../messages/en/common.json";
import enReports from "../../messages/en/reports.json";
import ptMessages from "../../messages/pt/common.json";
import { HoldingActivitySummary } from "./HoldingActivitySummary";
import PortfolioClosedPositions from "./PortfolioClosedPositions";
import { PortfolioHoldingLots } from "./PortfolioHoldingLots";
import PortfolioRealizedGains from "./PortfolioRealizedGains";
import PortfolioTransactionsTable from "./PortfolioTransactionsTable";

vi.mock("@/lib/api/portfolio/usePortfolioHoldingLots", () => ({
  default: vi.fn(),
}));
vi.mock("@/lib/api/portfolio/useRealizedGains", () => ({ default: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePathname: () => "/en/portfolio",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./PortfolioTransactionEditModal", () => ({ default: () => null }));
vi.mock("./PortfolioTransactionDeleteModal", () => ({ default: () => null }));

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

const systemZone = process.env.TZ;
afterEach(() => {
  cleanup();
  if (systemZone === undefined) delete process.env.TZ;
  else process.env.TZ = systemZone;
});

function show(node: React.ReactNode, locale: "en" | "pt" = "en") {
  const messages = locale === "pt" ? ptMessages : { ...enMessages, ...enReports };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale={locale} messages={messages}>
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  ).container;
}

const trade = (overrides: object) =>
  ({
    itemType: "TRANSACTION",
    transactionKey: 1,
    transactionDate: "2020-07-17T00:00:00.000Z",
    quantity: "10000000",
    settlementUnitAmount: "12.5",
    settlementAmount: "120",
    financialTransactionTypeKey: { financialTransactionTypeKey: 1, name: "BUY" },
    financialAssetKey: { financialAssetKey: 1, symbol: "EXMPL" },
    settlementCurrencyKey: { currencyKey: 151, code: "EUR" },
    portfolioKey: { portfolioKey: 5, name: "Main" },
    ...overrides,
  }) as unknown as PortfolioTransaction;

/** The cells of the table's only row: date, ticker, type, quantity, unit price, total, ... */
function cells(overrides: object, locale: "en" | "pt" = "en") {
  const container = show(
    <PortfolioTransactionsTable transactions={[trade(overrides)]} serverTotal={1} />,
    locale,
  );
  const row = [...container.querySelectorAll("tbody tr")].at(-1)!;
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "");
}

const DAY = "2020-07-17";
for (const [zone, stored] of [
  ["America/Sao_Paulo", `${DAY}T00:00:00.000Z`],
  ["America/Sao_Paulo", `${DAY}T12:00:00.000Z`],
  ["Pacific/Auckland", `${DAY}T12:00:00.000Z`],
  // Picked as 17 July in Madrid before web saved trades at noon UTC.
  ["Europe/Madrid", "2020-07-16T22:00:00.000Z"],
] as const) {
  test(`a trade stored at ${stored} shows as 17 July in ${zone}, wherever it is listed`, () => {
    process.env.TZ = zone;
    assert.equal(cells({ transactionDate: stored })[0], "17 Jul 2020");
    cleanup();

    vi.mocked(usePortfolioHoldingLots).mockReturnValue({
      data: {
        averageUnitCost: 1,
        costBasisMethod: "FIFO",
        lots: [{ date: stored, fees: 0, quantity: 1, remainingQuantity: 1, status: "OPEN", transactionKey: 1, unitCost: 1 }],
        openCostBasis: 1,
        openQuantity: 1,
        realizedCostBasis: 0,
      },
    } as unknown as ReturnType<typeof usePortfolioHoldingLots>);
    assert.match(show(<PortfolioHoldingLots currency="EUR" financialAssetKey={1} portfolioId="7" />).textContent ?? "", /Jul 17, 2020/);
    cleanup();

    // The report sends the viewer's trade day at UTC midnight, including for older trades.
    const reportDate = `${DAY}T00:00:00.000Z`;
    const totals = { costBasis: 1, proceeds: 1, realizedGain: 0, sales: 1 };
    vi.mocked(useRealizedGains).mockReturnValue({
      data: {
        byAsset: [],
        byYear: [{ ...totals, year: 2020 }],
        closedPositions: [{ ...totals, financialAssetKey: 1, financialAssetName: "Example", holdingPeriodStart: reportDate, lastSaleDate: reportDate, quantity: 1, symbol: "EXMPL" }],
        completeness: { currencyCode: "EUR", isComplete: true, unconvertedTransactions: 0 },
        currencyCode: "EUR",
        disposals: [{ ...totals, date: reportDate, financialAssetName: "Example", holdingPeriodStart: reportDate, portfolioName: "Main", quantity: 1, symbol: "EXMPL", transactionKey: 1 }],
        totals,
        year: null,
      },
    } as unknown as ReturnType<typeof useRealizedGains>);
    const sale = show(<PortfolioRealizedGains portfolioId={5} />).querySelector("tr[data-transaction-key]")!;
    const reportDay = "Jul 17, 2020";
    assert.equal(sale.textContent?.split(reportDay).length, 3);
    cleanup();
    assert.ok(show(<PortfolioClosedPositions portfolioId={5} />).textContent?.includes(reportDay));
    cleanup();

    const activity = show(
      <HoldingActivitySummary
        summary={{
          completeness: { currencyCode: "EUR", isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 },
          currencyCode: "EUR",
          dividendsReceived: 0,
          firstTransactionDate: stored,
          lastTransactionDate: stored,
          netInvested: 1,
          totalBought: 1,
          totalSold: 0,
          transactionCount: 1,
        }}
      />,
    );
    assert.match(activity.textContent ?? "", /Jul 17, 2020/);
  });
}

test("a trade without a date shows none", () => {
  assert.equal(cells({ transactionDate: null })[0], "—");
});

test("a low unit price is readable, in the reader's locale and the trade's currency", () => {
  const price = (settlementUnitAmount: string, code = "EUR", locale: "en" | "pt" = "en") => {
    const text = cells({ settlementUnitAmount, settlementCurrencyKey: { currencyKey: 1, code } }, locale)[4]!;
    cleanup();
    return text.replaceAll("\u00a0", " ");
  };
  assert.equal(price("0.000012"), "€0.000012");
  assert.equal(price("0.0045"), "€0.0045");
  assert.equal(price("0.000012", "EUR", "pt"), "0,000012 €");
  assert.equal(price("0.000012", "JPY"), "¥0.000012");
  // Ordinary prices and the total are as they were.
  assert.equal(price("185.2"), "€185.20");
  assert.equal(price("1.23456"), "€1.23");
  assert.equal(price("0.5"), "€0.50");
  assert.equal(cells({ settlementAmount: "0.0045" })[5], formatCurrencyForLocale(0.0045, "EUR", "en"));
});

test("a lot's low unit cost is readable, and its totals keep the currency's decimals", () => {
  vi.mocked(usePortfolioHoldingLots).mockReturnValue({
    data: {
      averageUnitCost: 0.000013,
      costBasisMethod: "FIFO",
      lots: [{ date: `${DAY}T00:00:00.000Z`, fees: 0, quantity: 1e7, remainingQuantity: 1e7, status: "OPEN", transactionKey: 1, unitCost: 0.000012 }],
      openCostBasis: 120,
      openQuantity: 1e7,
      realizedCostBasis: 0,
    },
  } as unknown as ReturnType<typeof usePortfolioHoldingLots>);
  const text = show(<PortfolioHoldingLots currency="EUR" financialAssetKey={1} portfolioId="7" />).textContent ?? "";
  assert.match(text, /€0\.000013/);
  assert.match(text, /€0\.000012/);
  assert.match(text, /€120\.00/);
});

test("under the asset, a phone reads the type, the quantity and which of several portfolios", () => {
  const dividend = trade({
    financialTransactionTypeKey: { financialTransactionTypeKey: 3, name: "DIVIDEND" },
    quantity: "2",
  });
  const asset = (props: object) => {
    const row = [
      ...show(
        <PortfolioTransactionsTable transactions={[dividend]} serverTotal={1} {...props} />,
      ).querySelectorAll("tbody tr"),
    ].at(-1)!;
    const text = row.querySelectorAll("td")[1]!.textContent;
    cleanup();
    return text;
  };
  const portfolioChoices = [
    { portfolioKey: 5, name: "Main" },
    { portfolioKey: 6, name: "Pension" },
  ];
  // "EX" is the mark that stands in for a logo.
  const typeAndQuantity = "EXEXMPLDividend, Quantity 2";
  assert.equal(asset({ portfolioChoices }), `${typeAndQuantity}Main`);
  // Named too when the filter is down to one of them, as on the phone.
  assert.equal(
    asset({ portfolioChoices, portfolioFilter: ["5"] }),
    `${typeAndQuantity}Main`,
  );
  // One portfolio's own page, or a household with one: nothing to tell apart.
  assert.equal(asset({ withPortfolioFilter: false, portfolioChoices }), typeAndQuantity);
  assert.equal(asset({}), typeAndQuantity);
});
