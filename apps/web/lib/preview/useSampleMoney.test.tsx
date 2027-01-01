// @vitest-environment jsdom
/**
 * The example amounts on the empty pages are in the reader's own currency, with its decimals
 * and at a size that makes sense in it: no euros for someone who keeps dollars, and no rent
 * of 1,200 yen.
 */
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import AccountsTransactionsEmptyState from "@/components/account/AccountsTransactionsEmptyState";
import BudgetsEmptyState from "@/components/budget/BudgetsEmptyState";
import GoalsEmptyState from "@/components/goals/GoalsEmptyState";
import PortfolioEmptyState from "@/components/portfolio/PortfolioEmptyState";
import PortfolioHoldingsEmptyState from "@/components/portfolio/PortfolioHoldingsEmptyState";
import PortfolioTransactionsEmptyState from "@/components/portfolio/PortfolioTransactionsEmptyState";
import { RecurringPaymentsPreview } from "@/components/recurring/RecurringNoAccountsEmptyState";

import commonMessages from "../../messages/en/common.json";
import ptMessages from "../../messages/pt/common.json";

const h = vi.hoisted(() => ({
  accounts: { data: undefined, isPending: true } as {
    data: { accounts: never[]; currencyCode?: string } | undefined;
    isPending: boolean;
  },
}));

vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({ viewer: false, canWrite: true, checking: false }),
}));

vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => h.accounts }));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => false,
}));

const keeps = (currencyCode?: string) => {
  h.accounts = { data: { accounts: [], currencyCode }, isPending: false };
};

beforeEach(() => keeps("EUR"));
afterEach(cleanup);

function textOf(node: ReactNode, locale = "en", messages: object = commonMessages) {
  const { container } = render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages as typeof commonMessages}
      onError={() => {}}
    >
      {node}
    </NextIntlClientProvider>,
  );
  const text = (container.textContent ?? "").replaceAll("\u00A0", " ");
  cleanup();
  return text;
}

const noop = () => {};
const budgets = <BudgetsEmptyState onCreateBudget={noop} />;

test.each([
  ["EUR", ["€1,200.00", "€1,500.00", "€85.00", "€1,605.00", "€2,050.00"]],
  ["USD", ["$1,200.00", "$1,500.00", "$85.00", "$1,605.00", "$2,050.00"]],
  ["JPY", ["¥120,000", "¥150,000", "¥8,500", "¥160,500", "¥205,000"]],
])("the empty budgets page's examples in %s", (currency, amounts) => {
  keeps(currency);
  const text = textOf(budgets);

  for (const amount of amounts) assert.ok(text.includes(amount), `${amount} in ${text}`);
  if (currency !== "EUR") assert.ok(!text.includes("€"), text);
  if (currency === "JPY") assert.ok(!/\d\.\d/u.test(text), text);
});

test("a currency of small units gets believable examples", () => {
  for (const [currency, rent] of [
    ["KRW", "₩1,200,000"],
    ["ISK", "120,000"],
    ["IDR", "12,000,000.00"],
  ]) {
    keeps(currency);
    assert.ok(textOf(budgets).includes(rent), currency);
  }
});

test("the locale still places the symbol", () => {
  keeps("USD");
  assert.ok(textOf(budgets, "pt").includes("85,00 US$"));
});

test("no currency is claimed before the reader's is known", () => {
  h.accounts = { data: undefined, isPending: true };
  assert.ok(!/[€$¥\d]/u.test(textOf(budgets)));
});

test("an answer that names no currency, or none at all, falls back to euros", () => {
  keeps(undefined);
  assert.ok(textOf(budgets).includes("€1,200.00"));
  h.accounts = { data: undefined, isPending: false };
  assert.ok(textOf(budgets).includes("€1,200.00"));
});

test.each([
  [
    "accounts transactions",
    <AccountsTransactionsEmptyState key="a" onAddAccount={noop} onAddTransaction={noop} />,
    ["-$42.30", "+$3,200.00", "$3,280.50"],
    ["-¥4,230", "+¥320,000", "¥328,050"],
  ],
  [
    "goals",
    <GoalsEmptyState key="g" onCreateGoal={noop} />,
    ["$2,400.00", "$6,000.00", "$850.00"],
    ["¥240,000", "¥600,000", "¥85,000"],
  ],
  [
    "portfolios",
    <PortfolioEmptyState key="p" onCreatePortfolio={noop} />,
    ["$24,680.50", "$2,720.30", "+$1,840.00"],
    ["¥2,468,050", "¥272,030", "+¥184,000"],
  ],
  [
    "holdings",
    <PortfolioHoldingsEmptyState key="h" onCreatePortfolio={noop} />,
    ["$1,895.00"],
    ["¥189,500"],
  ],
  [
    "portfolio transactions",
    <PortfolioTransactionsEmptyState key="t" onAddTransaction={noop} />,
    ["$185.20", "$1,852.00"],
    ["¥18,520", "¥185,200"],
  ],
])("the empty %s page's examples follow the currency too", (_page, node, dollars, yen) => {
  keeps("USD");
  const inDollars = textOf(node);
  for (const amount of dollars) assert.ok(inDollars.includes(amount), `${amount} in ${inDollars}`);
  assert.ok(!inDollars.includes("€"));

  keeps("JPY");
  const inYen = textOf(node);
  for (const amount of yen) assert.ok(inYen.includes(amount), `${amount} in ${inYen}`);
  assert.ok(!inYen.includes("€"));
});

test("the sample trades name their dates and types in the page's language", () => {
  const sample = <PortfolioTransactionsEmptyState onAddTransaction={noop} />;
  const english = textOf(sample);
  assert.ok(english.includes("Feb 14, 2026"), english);
  assert.ok(english.includes("Sell"), english);

  const portuguese = textOf(sample, "pt", ptMessages);
  assert.match(portuguese, /14 (de )?fev\.? (de )?2026|14\/02\/2026/u);
  assert.ok(portuguese.includes(ptMessages.sell), portuguese);
  assert.doesNotMatch(portuguese, /Feb|Jan 28|\b(Buy|Sell)\b/u);
});

test("the sample recurring payments are sized for the currency", () => {
  const text = textOf(<RecurringPaymentsPreview currencyCode="JPY" referenceTime={0} />);
  assert.ok(text.includes("¥1,599"), text);
});
