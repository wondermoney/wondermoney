// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import en from "../../messages/en/common.json";
import pt from "../../messages/pt/common.json";
import PortfolioAllocationGuidance from "./PortfolioAllocationGuidance";

afterEach(cleanup);

const row = (assetClass: string, driftPts: number) => ({
  assetClass,
  currentPct: 20 + driftPts,
  driftPts,
  targetPct: 20,
});

function renderGuidance(driftRows: ReturnType<typeof row>[], locale: "en" | "pt" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      <PortfolioAllocationGuidance driftRows={driftRows} />
    </NextIntlClientProvider>,
  );
}

test("names the classes below target in the reader's language, with the disclaimer", () => {
  renderGuidance(
    [row("Equities", 25), row("Cash & Equivalents", -9), row("Fixed Income", -16)],
    "pt",
  );
  assert.ok(
    screen.getByText(
      "Reforços futuros em Rendimento fixo e em Liquidez e equivalentes poderiam reduzir este desvio ao longo do tempo.",
    ),
  );
  assert.ok(screen.getByText(pt["portfolio-allocation-guidance-disclaimer"]));
});

test("names no class when three or more are below target", () => {
  renderGuidance([row("Equities", -6), row("Fixed Income", -7), row("Crypto", -8)]);
  assert.ok(screen.getByText(en["portfolio-allocation-guidance"].several));
});

test("says nothing while no class is far below its target", () => {
  const { container } = renderGuidance([row("Equities", 5), row("Fixed Income", -5)]);
  assert.equal(container.textContent, "");
});
