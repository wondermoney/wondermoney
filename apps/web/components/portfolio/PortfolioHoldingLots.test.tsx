// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { PortfolioHoldingLots } from "./PortfolioHoldingLots";

const refetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/portfolio/usePortfolioHoldingLots", () => ({
  default: () => ({
    error: new Error("Offline"),
    isError: true,
    isLoading: false,
    refetch,
  }),
}));

afterEach(cleanup);

test("can retry loading a holding's purchase lots", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <PortfolioHoldingLots
        currency="EUR"
        financialAssetKey={3}
        portfolioId="7"
      />
    </NextIntlClientProvider>,
  );

  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: messages["try-again"] }));
  expect(refetch).toHaveBeenCalledOnce();
});
