// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import navigation from "../../messages/en/navigation.json";
import FinancialMarketsWatchlist from "./FinancialMarketsWatchlist";

const refetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/financial-markets/useWatchlist", () => ({
  default: () => ({ error: new Error("Offline"), isError: true, isLoading: false, refetch }),
}));

afterEach(cleanup);

it("offers to reload a failed watchlist", () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...messages, ...navigation }} timeZone="UTC">
      <FinancialMarketsWatchlist />
    </NextIntlClientProvider>,
  );
  expect(screen.queryByText(messages["financial-markets-watchlist-empty-title"])).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: messages["try-again"] }));
  expect(refetch).toHaveBeenCalledOnce();
});
