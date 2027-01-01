// @vitest-environment jsdom
/** The full holdings table leads back to the portfolio it was opened from. */
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enCommon from "../../../../../../messages/en/common.json";
import PortfolioHoldingsClient from "./portfolio-holdings-client";

const h = vi.hoisted(() => ({
  holdings: [{}] as unknown[],
  portfolio: undefined as { portfolio: { name: string } } | undefined,
}));

const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

vi.mock("@/lib/api/portfolio/usePortfolioHoldings", () => ({
  default: () => ({ data: { holdings: h.holdings }, isLoading: false }),
}));
vi.mock("@/lib/api/portfolio/usePortfolio", () => ({
  default: () => ({ data: h.portfolio }),
}));
vi.mock("@/components/portfolio/PortfolioHoldingsTable", () => ({
  default: () => null,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: undefined, isPending: true }),
}));
vi.mock("@/components/portfolio/PortfolioTransactionAddModal", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  h.holdings = [{}];
});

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

test("with nothing held the way back is there too, under one page title", () => {
  h.holdings = [];
  h.portfolio = { portfolio: { name: "Retirement" } };
  renderPage();

  assert.equal(
    screen.getByRole("link", { name: "Retirement" }).getAttribute("href"),
    "/en/portfolio/7",
  );
  assert.equal(screen.getAllByRole("heading", { level: 1 }).length, 1);
});

test.each(["viewer", "loading"] as const)("offers no first trade while the reader is: %s", (access) => {
  household.access = access;
  h.holdings = [];
  renderPage();
  assert.equal(screen.queryByRole("button"), null);
});
