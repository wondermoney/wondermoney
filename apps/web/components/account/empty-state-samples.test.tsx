// @vitest-environment jsdom
/**
 * The example figures of the empty accounts and transactions pages are in the reader's
 * language, date format and currency, and tell one story: the same account, the same
 * transactions and totals that follow from them.
 */
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import deCategories from "../../messages/de/categories.json";
import deCommon from "../../messages/de/common.json";
import deHome from "../../messages/de/home.json";
import deOnboarding from "../../messages/de/onboarding.json";
import enCategories from "../../messages/en/categories.json";
import enCommon from "../../messages/en/common.json";
import enHome from "../../messages/en/home.json";
import enOnboarding from "../../messages/en/onboarding.json";
import esCategories from "../../messages/es/categories.json";
import esCommon from "../../messages/es/common.json";
import esHome from "../../messages/es/home.json";
import esOnboarding from "../../messages/es/onboarding.json";
import frCategories from "../../messages/fr/categories.json";
import frCommon from "../../messages/fr/common.json";
import frHome from "../../messages/fr/home.json";
import frOnboarding from "../../messages/fr/onboarding.json";
import itCategories from "../../messages/it/categories.json";
import itCommon from "../../messages/it/common.json";
import itHome from "../../messages/it/home.json";
import itOnboarding from "../../messages/it/onboarding.json";
import ptCategories from "../../messages/pt/categories.json";
import ptCommon from "../../messages/pt/common.json";
import ptHome from "../../messages/pt/home.json";
import ptOnboarding from "../../messages/pt/onboarding.json";
import AccountsEmptyStateV2 from "./AccountsEmptyStateV2";
import AccountsTransactionsEmptyState from "./AccountsTransactionsEmptyState";

const h = vi.hoisted(() => ({
  accounts: { data: undefined, isPending: true } as {
    data: { accounts: never[]; currencyCode?: string } | undefined;
    isPending: boolean;
  },
}));
vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => h.accounts }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => ({ id: "1" }) }));
vi.mock("@/lib/account/useOpenCreatedAccount", () => ({
  useOpenCreatedAccount: () => () => {},
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    isSuccess: true,
    data: { viewerAppuserKey: null, members: [] },
  }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => true,
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: () => null,
}));

const locales = {
  en: { ...enCommon, ...enHome, ...enCategories, ...enOnboarding },
  pt: { ...ptCommon, ...ptHome, ...ptCategories, ...ptOnboarding },
  es: { ...esCommon, ...esHome, ...esCategories, ...esOnboarding },
  it: { ...itCommon, ...itHome, ...itCategories, ...itOnboarding },
  fr: { ...frCommon, ...frHome, ...frCategories, ...frOnboarding },
  de: { ...deCommon, ...deHome, ...deCategories, ...deOnboarding },
};
type Locale = keyof typeof locales;

const pages = {
  accounts: <AccountsEmptyStateV2 />,
  transactions: (
    <AccountsTransactionsEmptyState
      onAddAccount={() => {}}
      onAddTransaction={() => {}}
      onImport={() => {}}
    />
  ),
};
type Page = keyof typeof pages;
const pageNames = Object.keys(pages) as Page[];

const keeps = (currencyCode: string) => {
  h.accounts = { data: { accounts: [], currencyCode }, isPending: false };
};
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 8, 20, 12), toFake: ["Date"] });
  keeps("EUR");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Every text of a page, one entry per text node. */
function textsOf(page: Page, locale: Locale) {
  const missing: string[] = [];
  const { container } = render(
    <NextIntlClientProvider
      locale={locale}
      messages={locales[locale] as typeof locales.en}
      onError={(error) => missing.push(error.message)}
    >
      {pages[page]}
    </NextIntlClientProvider>,
  );
  const texts: string[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = (walker.currentNode.textContent ?? "")
      .replaceAll("\u00A0", " ")
      .trim();
    if (text) texts.push(text);
  }
  cleanup();
  assert.deepEqual(missing, []);
  return texts;
}

const words = (texts: string[]) =>
  texts.filter((text) => /\p{L}{3}/u.test(text));

for (const page of pageNames) {
  for (const locale of ["pt", "es", "it", "fr", "de"] as const) {
    test(`the empty ${page} page has no English text in ${locale}`, () => {
      const english = new Set(words(textsOf(page, "en")));
      // Bank names and words the languages share.
      const shared = new Set(
        ["Banco BPI", "Revolut", "ActivoBank", "Taxi"].concat(
          locale === "fr" ? ["Transactions", "Date"] : [],
        ),
      );
      assert.deepEqual(
        words(textsOf(page, locale)).filter(
          (text) => english.has(text) && !shared.has(text),
        ),
        [],
      );
    });
  }

  test(`the empty ${page} page writes a currency of three decimals in two languages`, () => {
    keeps("KWD");
    const english = textsOf(page, "en").join(" ");
    const portuguese = textsOf(page, "pt").join(" ");
    assert.match(english, /KWD 3,280\.500/);
    assert.match(portuguese, /3280,500 KWD/);
    assert.match(english, /KWD 42\.300/);
    assert.match(portuguese, /42,300 KWD/);
    assert.doesNotMatch(english + portuguese, /€/);
  });

  test(`the empty ${page} page sizes its amounts for rupiah`, () => {
    keeps("IDR");
    const text = textsOf(page, "en").join(" ");
    assert.match(text, /IDR 32,805,000/);
    assert.doesNotMatch(text, /€/);
  });

  test(`the empty ${page} page dates its transactions the reader's way`, () => {
    assert.match(textsOf(page, "en").join(" "), /Sep 19/);
    assert.match(textsOf(page, "es").join(" "), /19 sept/);
  });

  test(`the empty ${page} page shows no currency before the reader's is known`, () => {
    h.accounts = { data: undefined, isPending: true };
    assert.doesNotMatch(textsOf(page, "en").join(" "), /[€$¥]/);
  });
}

test("each balance is the one before it plus the transaction", () => {
  const texts = textsOf("transactions", "en");
  const money = texts
    .filter((text) => /€/.test(text))
    .map((text) => Number(text.replace(/[€,]/g, "").replace("\u2212", "-")));
  const rows = Array.from({ length: money.length / 2 }, (_, i) => ({
    amount: money[i * 2]!,
    balance: money[i * 2 + 1]!,
  }));
  assert.equal(rows.length, 5);
  rows.slice(0, -1).forEach((row, i) => {
    assert.equal(
      Math.round((rows[i + 1]!.balance + row.amount) * 100),
      Math.round(row.balance * 100),
    );
  });
});

test("what the sample month saved is its income less what it spent", () => {
  const text = textsOf("accounts", "en").join(" ");
  for (const figure of ["€3,200", "€2,100", "€1,100", "34.4%"])
    assert.ok(text.includes(figure), `${figure} in ${text}`);
});

for (const page of pageNames) {
  test(`the empty ${page} page marks only money in, with a green plus`, () => {
    const { container } = render(
      <NextIntlClientProvider
        locale="en"
        messages={locales.en as typeof locales.en}
      >
        {pages[page]}
      </NextIntlClientProvider>,
    );
    const cell = (amount: string) => {
      const found = [...container.querySelectorAll("span, td")].find(
        (element) => element.textContent === amount,
      );
      assert.ok(found, amount);
      return found.className;
    };
    assert.match(cell("+€3,200.00"), /text-success-text/);
    assert.doesNotMatch(cell("-€42.30"), /success|destructive/);
  });
}
