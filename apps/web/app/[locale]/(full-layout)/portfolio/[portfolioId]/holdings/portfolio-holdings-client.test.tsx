// @vitest-environment jsdom
/** The full holdings table leads back to the portfolio it was opened from. */
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enCommon from "../../../../../../messages/en/common.json";
import PortfolioHoldingsClient from "./portfolio-holdings-client";

const h = vi.hoisted(() => ({
  portfolio: undefined as { portfolio: { name: string } } | undefined,
}));

vi.mock("@/lib/api/portfolio/usePortfolioHoldings", () => ({
  default: () => ({ data: { holdings: [{}] }, isLoading: false }),
}));
vi.mock("@/lib/api/portfolio/usePortfolio", () => ({
  default: () => ({ data: h.portfolio }),
}));
vi.mock("@/components/portfolio/PortfolioHoldingsTable", () => ({
  default: () => null,
}));
vi.mock("@/components/portfolio/PortfolioTransactionAddModal", () => ({
  default: () => null,
}));

afterEach(cleanup);

function renderPage() {
  render(
    <NextIntlClientProvider locale="en" messages={enCommon}>
      <PortfolioHoldingsClient
        portfolioId="7"
        serverRenderedAt={0}
        initialPortfolioHoldingsData={{ holdings: [] } as never}
      />
    </NextIntlClientProvider>,
  );
}

test("the back link names the portfolio and opens it", () => {
  h.portfolio = { portfolio: { name: "Retirement" } };
  renderPage();

  assert.equal(
    screen.getByRole("link", { name: "Retirement" }).getAttribute("href"),
    "/en/portfolio/7",
  );
});

test("until the portfolio's name is known the link still leads back", () => {
  h.portfolio = undefined;
  renderPage();

  assert.equal(
    screen.getByRole("link", { name: enCommon.portfolio }).getAttribute("href"),
    "/en/portfolio/7",
  );
});
