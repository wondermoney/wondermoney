// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { AMOUNT_MASK } from "@/lib/privacy/mask";
import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import messages from "../../messages/en/common.json";
import PortfolioHoldingsTable from "./PortfolioHoldingsTable";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/en/portfolio",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./PortfolioHoldingDetailsModal", () => ({ default: () => null }));

const holding: PortfolioHolding = {
  allocation: 100,
  averageBuyPrice: 41.2,
  currency: "EUR",
  currentPrice: 48.9,
  currentValue: 1833.75,
  financialAssetKey: 1,
  financialAssetName: "Example Equity Fund",
  financialAssetSymbol: "EXMPL",
  financialAssetType: "ETF",
  quantity: 37.5,
  unrealizedGains: 288.75,
  unrealizedGainsPercentage: 18.69,
};

function renderTable(hidden: boolean) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WithPrivacyMode hidden={hidden}>
        <PortfolioHoldingsTable transactions={[holding]} />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  setStoredPrivacyMode(false);
});

test("the holdings table shows how many units are held", () => {
  const { container } = renderTable(false);
  assert.match(container.textContent ?? "", /37\.5/);
});

test("privacy mode masks the quantity, since quantity × price is the value", () => {
  setStoredPrivacyMode(true);
  const { container } = renderTable(true);

  const text = container.textContent ?? "";
  assert.doesNotMatch(text, /37[.,]5/);
  assert.doesNotMatch(text, /1,?833/);
  assert.ok(text.includes(AMOUNT_MASK));
  // The asset itself stays identifiable.
  assert.match(text, /EXMPL/);
});

test("a holding whose cost has no exchange rate shows no average price or gain, and says why", () => {
  const { container, getByRole } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WithPrivacyMode hidden={false}>
        <PortfolioHoldingsTable
          transactions={[
            {
              ...holding,
              completeness: {
                currencyCode: "EUR",
                isComplete: false,
                unconvertedCurrencies: ["GBP"],
                unconvertedTransactions: 1,
              },
              realizedGains: null,
              unrealizedGains: null,
              unrealizedGainsPercentage: null,
            },
          ]}
        />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );

  const text = container.textContent ?? "";
  assert.doesNotMatch(text, /41[.,]2/);
  assert.doesNotMatch(
    text,
    new RegExp(messages["portfolio-holdings-gains-pending"]),
  );
  assert.match(getByRole("note").textContent ?? "", /GBP/);
});

test("a holding whose only unconverted trade was sold keeps its average price, and says why its realized gain is missing", () => {
  const { container, getByRole } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WithPrivacyMode hidden={false}>
        <PortfolioHoldingsTable
          transactions={[
            {
              ...holding,
              completeness: {
                currencyCode: "EUR",
                isComplete: true,
                unconvertedCurrencies: [],
                unconvertedTransactions: 0,
              },
              realizedCompleteness: {
                currencyCode: "EUR",
                isComplete: false,
                unconvertedCurrencies: ["GBP"],
                unconvertedTransactions: 1,
              },
              realizedGains: null,
            },
          ]}
        />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );

  assert.match(container.textContent ?? "", /41[.,]2/);
  assert.match(getByRole("note").textContent ?? "", /GBP/);
});


test("the note counts distinct trades across open and realized gains", () => {
  const missing = { currencyCode: "EUR", isComplete: false, unconvertedCurrencies: ["CAD", "GBP"], unconvertedTransactions: 2 };
  const { getByRole } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WithPrivacyMode hidden={false}>
        <PortfolioHoldingsTable transactions={[{
          ...holding,
          completeness: missing,
          realizedCompleteness: { ...missing, unconvertedCurrencies: ["GBP", "JPY"], unconvertedTransactions: 3 },
          gainsCompleteness: { ...missing, unconvertedCurrencies: ["CAD", "GBP", "JPY"], unconvertedTransactions: 4 },
        }]} />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );
  const note = getByRole("note").textContent ?? "";
  assert.match(note, /4/);
  assert.match(note, /CAD/);
  assert.match(note, /GBP/);
  assert.match(note, /JPY/);
});

test("a savings certificate of série C says it can't be valued, and one of another series that it waits", () => {
  const textOf = (
    values: Partial<PortfolioHolding>,
    overview?: { moves: ReadonlyMap<string, never>; periodLabel: string },
  ) => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <WithPrivacyMode hidden={false}>
          <PortfolioHoldingsTable
            overview={overview}
            transactions={[
              {
                ...holding,
                currentPrice: null,
                financialAssetSymbol: "CA-SERIE-C",
                financialAssetType: "Savings Certificate",
                ...values,
              },
            ]}
          />
        </WithPrivacyMode>
      </NextIntlClientProvider>,
    );
    const text = container.textContent ?? "";
    cleanup();
    return text;
  };
  const notValued = messages["portfolio-certificate-not-valued"];
  const unvalued = {
    allocation: null,
    currentValue: null,
    unrealizedGains: null,
    unrealizedGainsPercentage: null,
  };

  assert.ok(!textOf({}).includes(notValued));
  for (const text of [
    textOf(unvalued),
    textOf(unvalued, { moves: new Map(), periodLabel: "1M" }),
  ]) {
    assert.ok(text.includes(notValued));
    for (const promise of [
      "portfolio-holdings-partial-note",
      "portfolio-holdings-value-pending",
      "portfolio-holdings-gains-pending",
      "portfolio-holdings-allocation-pending",
      "portfolio-holdings-price-pending",
    ] as const)
      assert.ok(!text.includes(messages[promise]), promise);
  }
  // Another series is only waiting, for an exchange rate say.
  for (const text of [
    textOf({ ...unvalued, financialAssetSymbol: "CA-SERIE-F" }),
    textOf(
      { ...unvalued, financialAssetSymbol: "CA-SERIE-F" },
      { moves: new Map(), periodLabel: "1M" },
    ),
  ]) {
    assert.ok(!text.includes(notValued));
    assert.ok(text.includes(messages["portfolio-holdings-value-pending"]));
  }
});
