// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import frMessages from "../../messages/fr/common.json";
import HoldingValuationMetrics from "./HoldingValuationMetrics";

vi.mock("@/lib/api/portfolio/useHoldingValuation", () => ({
  default: () => ({ data: { valuation: { peRatio: 28.5, currentRatio: null } } }),
}));

afterEach(cleanup);

it("writes the ratios in the app's language", () => {
  render(
    <NextIntlClientProvider locale="fr" messages={frMessages} timeZone="UTC">
      <HoldingValuationMetrics symbol="7203.TSE" />
    </NextIntlClientProvider>,
  );

  expect(
    screen.getByText(frMessages["pe-ratio"]).parentElement?.textContent,
  ).toContain("28,50");
});
