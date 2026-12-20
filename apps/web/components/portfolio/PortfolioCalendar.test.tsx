// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioCalendar from "./PortfolioCalendar";

const refetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/portfolio/usePortfolioCalendar", () => ({
  default: () => ({ isError: true, isLoading: false, refetch }),
}));

afterEach(cleanup);

test("reports a calendar load failure and offers a retry", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PortfolioCalendar />
    </NextIntlClientProvider>,
  );
  assert.equal(Boolean(screen.queryByText(messages["no-upcoming-events"])), false);
  assert.ok(screen.getByRole("alert").textContent?.includes(messages["error-loading-data"]));
  await userEvent.click(screen.getByRole("button", { name: messages.retry }));
  assert.equal(refetch.mock.calls.length, 1);
});
