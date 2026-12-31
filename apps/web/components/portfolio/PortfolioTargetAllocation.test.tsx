// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import deMessages from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import PortfolioTargetAllocation from "./PortfolioTargetAllocation";

afterEach(cleanup);

test("says which asset classes are over, under, near or on their target", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PortfolioTargetAllocation
        driftRows={[
          { assetClass: "Equities", currentPct: 70, driftPts: 10, targetPct: 60 },
          { assetClass: "Fixed Income", currentPct: 20, driftPts: -10, targetPct: 30 },
          { assetClass: "Crypto", currentPct: 8, driftPts: 3, targetPct: 5 },
          { assetClass: "Alternatives", currentPct: 2, driftPts: 2, targetPct: 0 },
        ]}
      />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByText("+10.0% (Overweight)"));
  assert.ok(screen.getByText(/^[-−]10\.0% \(Underweight\)$/));
  assert.ok(screen.getByText("+3.0%"));
  assert.ok(screen.getByText("+2.0% (On target)"));
});

test("names the asset classes in the reader's language", () => {
  render(
    <NextIntlClientProvider locale="de" messages={deMessages}>
      <PortfolioTargetAllocation
        driftRows={[
          { assetClass: "Fixed Income", currentPct: 20, driftPts: -10, targetPct: 30 },
          { assetClass: "Unclassified", currentPct: 1, driftPts: 1, targetPct: 0 },
          { assetClass: "Rare stamps", currentPct: 0, driftPts: 0, targetPct: 0 },
        ]}
      />
    </NextIntlClientProvider>,
  );
  assert.ok(screen.getByText("Anleihen"));
  assert.ok(screen.getByText("Ohne Anlageklasse"));
  // A class this version of the app has no word for keeps the API's.
  assert.ok(screen.getByText("Rare stamps"));
});
