// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

import germanMessages from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import PortfolioHoldingsTable from "./PortfolioHoldingsTable";
import PortfolioPositions from "./PortfolioPositions";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/portfolio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./PortfolioHoldingDetailsModal", () => ({ default: () => null }));
vi.mock("@/lib/api/portfolio/usePortfolioAllocation", () => ({
  default: () => ({
    data: {
      byAsset: [
        { percentage: 80, type: "BIG", value: 800 },
        { percentage: 20, type: "SML", value: 200 },
      ],
      bySector: [{ percentage: 100, type: "Other", value: 1000 }],
      byType: [{ percentage: 100, type: "ETF", value: 1000 }],
    },
  }),
}));
vi.mock("@/lib/api/portfolio/usePortfolioTopMovers", () => ({
  default: () => ({
    data: {
      gainers: [{ change: 12.5, contribution: 999, name: "Big", ticker: "BIG" }],
      losers: [],
      period: "YTD",
    },
  }),
}));

afterEach(cleanup);

const holding = (
  symbol: string,
  key: number,
  currentValue: number,
): PortfolioHolding =>
  ({
    allocation: currentValue / 10,
    averageBuyPrice: 10,
    currency: "EUR",
    currentPrice: 20,
    currentValue,
    financialAssetKey: key,
    financialAssetName: `${symbol} fund`,
    financialAssetSymbol: symbol,
    financialAssetType: "ETF",
    quantity: 2,
    unrealizedGains: 50,
    unrealizedGainsPercentage: 25,
  }) as unknown as PortfolioHolding;

function renderPositions(
  props: {
    error?: unknown;
    holdings?: PortfolioHolding[];
    onRetry?: () => void;
    portfolioId?: number;
  } = {},
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <PortfolioPositions
        portfolioId={null}
        holdings={
          props.error ? undefined : [holding("SML", 1, 200), holding("BIG", 2, 800)]
        }
        isLoading={false}
        period="YTD"
        periodLabel="Year to date"
        {...props}
      />
    </NextIntlClientProvider>,
  );
}

test("positions run largest first, with the price's own move and never an amount for it", () => {
  renderPositions();

  const [head, big, small] = screen.getAllByRole("row");
  assert.ok(head.textContent?.includes("Price, year to date"));
  assert.ok(big.textContent?.includes("BIG"));
  assert.ok(big.textContent?.includes("+12.5%"));
  // The API's contribution applies the whole period's move to today's value.
  assert.ok(!big.textContent?.includes("999"));
  assert.ok(within(small).getByText("—"));
});

test("in German the period keeps the capital of its noun in the column head", () => {
  render(
    <NextIntlClientProvider locale="de" messages={germanMessages} timeZone="UTC">
      <PortfolioPositions
        portfolioId={null}
        holdings={[holding("BIG", 2, 800)]}
        isLoading={false}
        period="YTD"
        periodLabel={germanMessages["year-to-date"]}
      />
    </NextIntlClientProvider>,
  );

  assert.ok(screen.getAllByRole("row")[0].textContent?.includes("Kurs, seit Jahresbeginn"));
});

test("the bar names its parts for a screen reader, and follows the chosen split", async () => {
  renderPositions();
  assert.ok(screen.getByRole("img", { name: "BIG 80.0%, SML 20.0%" }));

  await userEvent
    .setup()
    .click(screen.getByRole("tab", { name: messages["by-sector"] }));
  assert.ok(
    screen.getByRole("img", {
      name: `${messages["portfolio-overview"].other} 100.0%`,
    }),
  );
});

test("holdings that failed to load are an error to retry, not an empty portfolio", async () => {
  const onRetry = vi.fn();
  renderPositions({ error: new Error("down"), onRetry });

  assert.equal(screen.queryByText(messages["no-holdings"]), null);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: messages.retry }));
  assert.equal(onRetry.mock.calls.length, 1);
});

test("a portfolio's holdings link to the full table, which has the columns this one leaves out", () => {
  renderPositions({ portfolioId: 7 });

  assert.equal(
    screen
      .getByRole("link", { name: messages["portfolio-overview"]["full-table"] })
      .getAttribute("href"),
    "/en/portfolio/7/holdings",
  );
});

test("the full table is one portfolio's, so the overview of all of them has no link to it", () => {
  renderPositions();
  assert.equal(screen.queryByRole("link"), null);
});

test("with nothing held there is no full table to open", () => {
  renderPositions({ holdings: [], portfolioId: 7 });
  assert.equal(screen.queryByRole("link"), null);
});

test("the section and the full table name the same figures alike, and sign a gain", () => {
  const headings = () =>
    screen.getAllByRole("columnheader").map((head) => head.textContent);
  renderPositions({ portfolioId: 7 });
  const section = headings().filter((name) => !name?.startsWith("Price, "));
  cleanup();

  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <PortfolioHoldingsTable transactions={[holding("BIG", 2, 800)]} />
    </NextIntlClientProvider>,
  );
  const full = headings();
  for (const name of section) assert.ok(full.includes(name), `${name} in ${full.join()}`);
  assert.ok(screen.getAllByRole("row")[1].textContent?.includes("+€50.00"));
});
