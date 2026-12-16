// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import common from "../../messages/en/common.json";
import reports from "../../messages/en/reports.json";
import PortfolioRealizedGains from "./PortfolioRealizedGains";

const state = vi.hoisted(() => ({ refetch: vi.fn(), initialFailure: false }));
vi.mock("@/lib/api/portfolio/useRealizedGains", () => ({
  default: (_portfolioId: number, year: number | null) => {
    if (year !== null || state.initialFailure) return { isLoading: false, isError: true, refetch: state.refetch };
    const totals = { costBasis: 25, proceeds: 50, realizedGain: 25, sales: 1 };
    return {
      data: { byYear: [{ year: 2026, ...totals }], currencyCode: "EUR", disposals: [], totals, year: null },
      refetch: state.refetch,
    };
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.initialFailure = false;
});

function renderGains() {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...reports }}>
      <PortfolioRealizedGains portfolioId={7} />
    </NextIntlClientProvider>,
  );
}

test("reports a failed year filter and withholds an empty CSV while it retries", async () => {
  renderGains();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "2026" }));

  expect(screen.getByRole("alert").textContent).toContain(common["error-loading-data"]);
  expect(screen.queryByRole("button", { name: reports.reports.export.csv })).toBeNull();
  await user.click(screen.getByRole("button", { name: common.retry }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

test("offers to retry when the initial gains request fails", async () => {
  state.initialFailure = true;
  renderGains();

  expect(screen.getByRole("alert").textContent).toContain(common["error-loading-data"]);
  await userEvent.click(screen.getByRole("button", { name: common.retry }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
