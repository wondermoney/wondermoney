// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test } from "vitest";

import type {
  DashboardSummary,
  PeriodReturns,
} from "@/lib/api/portfolio/usePortfolioDashboard";
import type { PortfolioMetrics } from "@/lib/api/portfolio/usePortfolioMetrics";
import { normalizeFinancialLocale } from "@/lib/utils/formatCurrency";

import enMessages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import ptMessages from "../../messages/pt/common.json";
import PortfolioDashboardSummary from "./PortfolioDashboardSummary";
import PortfolioReturns from "./PortfolioReturns";

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const summary: DashboardSummary = {
  assetCount: 2,
  currency: "EUR",
  lastUpdated: "2026-10-20T10:00:00.000Z",
  periodLabel: "1Y",
  periodReturn: 3.2,
  realizedGains: 40,
  totalGainLoss: 90,
  totalGainLossPercent: 9,
  totalValue: 1000,
  unrealizedGains: 50,
};

const periodReturns = (
  overrides: Partial<PeriodReturns> = {},
): PeriodReturns => ({
  timeWeighted: 10.5,
  moneyWeighted: -2.25,
  moneyWeightedAnnualized: false,
  missingSnapshotDates: [],
  ...overrides,
});

const locales = [
  { locale: "en", messages: enMessages },
  { locale: "pt", messages: ptMessages },
  { locale: "es", messages: esMessages },
] as const;

function renderSummary(
  value: DashboardSummary,
  locale = "en",
  messages: Record<string, unknown> = enMessages,
  metrics?: PortfolioMetrics,
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <PortfolioDashboardSummary summary={value} />
      <PortfolioReturns
        summary={value}
        metrics={metrics}
        periodLabel="1 year"
      />
    </NextIntlClientProvider>,
  );
}

const copy = enMessages["portfolio-overview"];

/** The `dd` of the figure whose label is `name`. */
function figure(name: string) {
  const term = screen
    .getAllByRole("term")
    .find((dt) => dt.textContent?.startsWith(name));
  assert.ok(term, `no figure named ${name}`);
  const value = term.nextElementSibling;
  assert.ok(value);
  return value as HTMLElement;
}

for (const { locale, messages } of locales) {
  test(`both period returns are signed percentages in ${locale}'s format, each with its explanation`, () => {
    renderSummary(
      { ...summary, periodReturns: periodReturns() },
      locale,
      messages,
    );
    const copy = messages["portfolio-overview"];
    const percent = new Intl.NumberFormat(normalizeFinancialLocale(locale), {
      style: "percent",
      maximumFractionDigits: 2,
      signDisplay: "exceptZero",
    });

    for (const [name, value] of [
      [copy["investments-returned"], 0.105],
      [copy["your-money-returned"], -0.0225],
    ] as const) {
      assert.equal(figure(name).textContent, percent.format(value).replace("-", "−"));
      assert.ok(
        screen.getByRole("button", {
          name: messages["metric-help-label"].replace("{metric}", name),
        }),
      );
    }
  });
}

test("the money-weighted return says when it is a yearly rate", () => {
  renderSummary({
    ...summary,
    periodReturns: periodReturns({ moneyWeightedAnnualized: true }),
  });

  assert.ok(figure(copy["your-money-returned-yearly"]));
  assert.equal(
    screen
      .getAllByRole("term")
      .some((dt) => dt.textContent === copy["your-money-returned"]),
    false,
  );
});

test("a return that cannot be measured reads as unavailable, not zero", () => {
  renderSummary({
    ...summary,
    periodReturns: periodReturns({ timeWeighted: null, moneyWeighted: null }),
  });

  for (const name of [
    copy["investments-returned"],
    copy["your-money-returned"],
  ]) {
    assert.equal(
      figure(name).textContent,
      enMessages["portfolio-metric-unavailable"],
    );
  }
});

const metrics: PortfolioMetrics = {
  annualYield: null,
  assetAllocation: {},
  currentValue: 1000,
  maxDrawdown: 5.6,
  riskLevel: "High",
  sharpeRatio: null,
  totalReturn: null,
  volatility: 46.9,
};

test("the risk measures say what is missing, and a fall is negative", () => {
  renderSummary(
    { ...summary, periodReturns: periodReturns() },
    "en",
    enMessages,
    metrics,
  );

  assert.match(figure(copy["largest-fall"]).textContent ?? "", /^[-−]5\.6%$/);
  assert.equal(figure(enMessages.volatility).textContent, "46.9%");
  assert.equal(figure(enMessages["risk-level"]).textContent, enMessages.high);
  assert.ok(screen.getByText(copy["needs-a-year"]));
  cleanup();

  renderSummary(summary, "en", enMessages, {
    ...metrics,
    annualYield: 12,
    maxDrawdown: null,
    riskLevel: null,
    sharpeRatio: 1.234,
    volatility: null,
  });
  assert.equal(
    figure(copy["largest-fall"]).textContent,
    enMessages["portfolio-metric-drawdown-unavailable"],
  );
  assert.equal(
    figure(enMessages.volatility).textContent,
    enMessages["portfolio-metric-volatility-unavailable"],
  );
  assert.equal(
    figure(enMessages["risk-level"]).textContent,
    enMessages["portfolio-metric-risk-unavailable"],
  );
  assert.equal(figure(enMessages["sharpe-ratio"]).textContent, "1.23");
  assert.equal(screen.queryByText(copy["needs-a-year"]), null);
});

test("days without a snapshot are noted, and only when there are some", () => {
  renderSummary({
    ...summary,
    periodReturns: periodReturns({
      missingSnapshotDates: ["2026-03-01", "2026-03-02"],
    }),
  });
  assert.match(screen.getByRole("note").textContent ?? "", /\b2\b/);
  cleanup();

  renderSummary({ ...summary, periodReturns: periodReturns() });
  assert.equal(screen.queryByRole("note"), null);
});

test("without period returns from the API, only the simple return is shown", () => {
  renderSummary(summary);

  assert.equal(figure(copy["investments-returned"]).textContent, "+3.2%");
  assert.equal(
    screen
      .getAllByRole("term")
      .some((dt) => dt.textContent?.startsWith(copy["your-money-returned"])),
    false,
  );
});

for (const { locale, messages } of locales) {
  test(`a holding with no current price makes the gains and returns unknown, saying why, in ${locale}`, () => {
    renderSummary(
      {
        ...summary,
        isComplete: false,
        periodReturn: null,
        periodReturns: periodReturns({
          timeWeighted: null,
          moneyWeighted: null,
        }),
      },
      locale,
      messages,
    );

    const copy = messages["portfolio-overview"];
    assert.ok(screen.getByText(copy["gain-unknown"]));
    for (const name of [
      copy.unrealized,
      copy["investments-returned"],
      copy["your-money-returned"],
    ]) {
      assert.ok(
        figure(name).textContent?.startsWith(
          messages["portfolio-no-current-price"],
        ),
        name,
      );
    }
    // Realized gains need no current price: still shown.
    assert.ok(
      !figure(copy.realized).textContent?.startsWith(
        messages["portfolio-no-current-price"],
      ),
    );
  });
}

test("a trade with no exchange rate makes the gains unknown and says which currency", () => {
  renderSummary({
    ...summary,
    completeness: {
      currencyCode: "EUR",
      isComplete: false,
      unconvertedCurrencies: ["GBP"],
      unconvertedTransactions: 1,
    },
    isComplete: true,
  });

  assert.ok(screen.getByText(copy["gain-unknown"]));
  for (const name of [copy.unrealized, copy.realized]) {
    assert.ok(figure(name).textContent?.startsWith("—"), name);
  }
  assert.match(screen.getByRole("note").textContent ?? "", /GBP/);
});

test("whole figures carry no note", () => {
  renderSummary({
    ...summary,
    completeness: {
      currencyCode: "EUR",
      isComplete: true,
      unconvertedCurrencies: [],
      unconvertedTransactions: 0,
    },
    isComplete: true,
  });

  assert.equal(screen.queryByRole("note"), null);
  assert.equal(screen.queryByText(copy["gain-unknown"]), null);
});

test("a missing rate hides only the part of the gains it reaches", () => {
  const whole = {
    currencyCode: "EUR",
    isComplete: true,
    unconvertedCurrencies: [],
    unconvertedTransactions: 0,
  };
  const missing = {
    ...whole,
    isComplete: false,
    unconvertedCurrencies: ["GBP"],
    unconvertedTransactions: 1,
  };
  // Only an open position's cost misses a rate: the realized gain stays.
  renderSummary({
    ...summary,
    completeness: missing,
    isComplete: true,
    realizedCompleteness: whole,
    unrealizedCompleteness: missing,
  });
  assert.ok(
    figure(copy.unrealized).textContent?.startsWith("—"),
  );
  assert.ok(!figure(copy.realized).textContent?.startsWith("—"));
  cleanup();

  // Only a sale read an unconverted trade: the unrealized gain stays.
  renderSummary({
    ...summary,
    completeness: missing,
    isComplete: true,
    realizedCompleteness: missing,
    unrealizedCompleteness: whole,
  });
  assert.ok(figure(copy.realized).textContent?.startsWith("—"));
  assert.ok(
    !figure(copy.unrealized).textContent?.startsWith("—"),
  );
});
