// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { CreditCardSummary } from "@/lib/api/account/useCreditCardSummaries";

import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import { CreditCardsSection } from "./CreditCardsSection";

const state = vi.hoisted(() => ({
  accounts: [] as {
    accountKey: number;
    closed?: boolean;
    creditCard?: object | null;
  }[],
  cards: undefined as CreditCardSummary[] | undefined,
  error: null as Error | null,
  requested: [] as { member: unknown; enabled: unknown }[],
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: unknown }) => (
    <a href={href} {...props}>
      {children as React.ReactNode}
    </a>
  ),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: state.accounts } }),
}));
vi.mock("@/lib/api/account/useCreditCardSummaries", () => ({
  default: (member: unknown, options?: { enabled?: boolean }) => {
    state.requested.push({ member, enabled: options?.enabled });
    return {
      data: state.cards === undefined ? undefined : { creditCards: state.cards },
      error: state.error,
      isPending: state.cards === undefined && !state.error,
      refetch: () => {},
    };
  },
}));

const messages = { ...commonMessages, ...homeMessages };

function card(overrides: Partial<CreditCardSummary> = {}): CreditCardSummary {
  return {
    accountKey: 7,
    accountName: "Visa",
    currency: "EUR",
    installments: { amount: 0, count: 0 },
    openStatement: {
      balance: 60.15,
      charges: 60.15,
      dueDate: "2026-04-10",
      payments: 0,
      periodEnd: "2026-03-25",
      periodStart: "2026-02-26",
    },
    unpaidStatement: null,
    ...overrides,
  };
}

function renderSection(member: number | "shared" | null = null) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CreditCardsSection member={member} />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.accounts = [];
  state.cards = undefined;
  state.error = null;
  state.requested = [];
});

test("renders nothing, and asks nothing, without a credit card among the accounts", () => {
  state.accounts = [{ accountKey: 1, creditCard: null }];
  const { container } = renderSection();

  assert.equal(container.innerHTML, "");
  assert.deepEqual(state.requested, [{ member: null, enabled: false }]);
});

test("renders nothing when no card is left under the member filter", () => {
  state.accounts = [{ accountKey: 7, creditCard: {} }];
  state.cards = [];
  const { container } = renderSection(4);

  assert.equal(container.innerHTML, "");
  assert.deepEqual(state.requested, [{ member: 4, enabled: true }]);
});

test("shows each card's open statement and links it to the card's statements tab", () => {
  state.accounts = [{ accountKey: 7, creditCard: {} }];
  state.cards = [card({ installments: { amount: 37.5, count: 2 } })];
  renderSection();

  assert.ok(screen.getByRole("heading", { name: "Credit cards" }));
  const link = screen.getByRole("link", { name: "View the statements of Visa" });
  assert.equal(link.getAttribute("href"), "/accounts/7?tab=statements");
  const row = link.closest("li");
  assert.ok(row?.textContent?.includes("60.15"));
  assert.match(row?.textContent ?? "", /Open statement, closes .+, due .+/);
  assert.match(row?.textContent ?? "", /2 installments this month: .*37\.50/);
});

test("marks the last statement overdue in words, not by color alone", () => {
  state.accounts = [{ accountKey: 7, creditCard: {} }];
  state.cards = [
    card({
      unpaidStatement: {
        balance: 70,
        dueDate: "2026-03-10",
        periodEnd: "2026-02-25",
        periodStart: "2026-01-26",
        status: "overdue",
      },
    }),
  ];
  renderSection();

  assert.match(
    screen.getByRole("listitem").textContent ?? "",
    /Overdue: .*70\.00 from the last statement/,
  );
});

test("a closed statement not yet due reads as one to pay", () => {
  state.accounts = [{ accountKey: 7, creditCard: {} }];
  state.cards = [
    card({
      unpaidStatement: {
        balance: 80,
        dueDate: "2026-03-10",
        periodEnd: "2026-02-25",
        periodStart: "2026-01-26",
        status: "closed",
      },
    }),
  ];
  renderSection();

  const text = screen.getByRole("listitem").textContent ?? "";
  assert.match(text, /Last statement: .*80\.00 to pay by/);
  assert.doesNotMatch(text, /Overdue/);
});

test("a failed load keeps the section with a retry", () => {
  state.accounts = [{ accountKey: 7, creditCard: {} }];
  state.error = new Error("boom");
  renderSection();

  assert.ok(screen.getByRole("heading", { name: "Credit cards" }));
  assert.ok(screen.getByRole("button"));
});
