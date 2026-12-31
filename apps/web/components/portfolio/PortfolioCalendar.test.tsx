// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { instanceFeatures, queryClientWithInstance } from "@/lib/api/instance/instance-fixture";

import messages from "../../messages/en/common.json";
import PortfolioCalendar from "./PortfolioCalendar";

const calendar = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/api/portfolio/usePortfolioCalendar", () => ({
  default: () => calendar.current,
}));

const nothingScheduled = { data: { dividends: [] }, isError: false, isLoading: false };

beforeEach(() => {
  calendar.current = nothingScheduled;
});
afterEach(cleanup);

function renderCalendar(marketDataCapabilities: string[] = ["quote", "dividends"]) {
  render(
    <QueryClientProvider
      client={queryClientWithInstance(instanceFeatures({ marketDataCapabilities }))}
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioCalendar />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const upcoming = messages["portfolio-overview"];

test("reports a calendar load failure and offers a retry", async () => {
  const refetch = vi.fn();
  calendar.current = { isError: true, isLoading: false, refetch };
  renderCalendar();
  assert.equal(screen.queryByText(upcoming["nothing-upcoming"]), null);
  assert.ok(screen.getByRole("alert").textContent?.includes(messages["error-loading-data"]));
  await userEvent.click(screen.getByRole("button", { name: messages.retry }));
  assert.equal(refetch.mock.calls.length, 1);
});

test("says none are scheduled when the server could have found some", () => {
  renderCalendar();
  assert.ok(screen.getByText(upcoming["nothing-upcoming"]));
  assert.equal(screen.queryByText(upcoming["dividends-unavailable"]), null);
});

test("says market data is unavailable on a server with no source of dividends", () => {
  renderCalendar(["quote", "dailyHistory"]);
  assert.ok(screen.getByText(upcoming["dividends-unavailable"]));
  assert.equal(screen.queryByText(upcoming["nothing-upcoming"]), null);
});

test("says a failed lookup failed instead of claiming there are none", async () => {
  const refetch = vi.fn();
  calendar.current = {
    data: { dividends: [], dividendsStatus: "failed" },
    isError: false,
    isLoading: false,
    refetch,
  };
  renderCalendar();
  assert.equal(screen.queryByText(upcoming["nothing-upcoming"]), null);
  assert.ok(screen.getByRole("alert").textContent?.includes(messages["error-loading-data"]));
  await userEvent.click(screen.getByRole("button", { name: messages.retry }));
  assert.equal(refetch.mock.calls.length, 1);
});

test("shows what it found when some holdings could not be checked, and says so", async () => {
  const refetch = vi.fn();
  calendar.current = {
    data: {
      dividends: [{ date: "2999-01-15", symbol: "AAPL" }],
      dividendsStatus: "partial",
    },
    isError: false,
    isLoading: false,
    refetch,
  };
  renderCalendar();
  assert.ok(screen.getByText("AAPL"));
  assert.ok(screen.getByText(upcoming["upcoming-partial"]));
  await userEvent.click(screen.getByRole("button", { name: messages.retry }));
  assert.equal(refetch.mock.calls.length, 1);
});

test("does not say none are scheduled for holdings it could not check", () => {
  calendar.current = {
    data: { dividends: [], dividendsStatus: "partial" },
    isError: false,
    isLoading: false,
  };
  renderCalendar();
  assert.ok(screen.getByText(upcoming["nothing-upcoming-partial"]));
  assert.equal(screen.queryByText(upcoming["nothing-upcoming"]), null);
});
