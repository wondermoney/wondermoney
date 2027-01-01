// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import type { TransactionReviewSummary } from "@/lib/api/account/useTransactionReviewSummary";
import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import categoriesMessages from "../../messages/en/categories.json";
import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import { LatestTransactionsSection } from "./LatestTransactionsSection";

const state = vi.hoisted(() => ({
  promoted: false,
  access: "write",
  summary: undefined as TransactionReviewSummary | undefined,
  transactions: [] as Transaction[],
  latestError: null as Error | null,
  daily: { data: undefined, error: null, isPending: false } as Record<
    string,
    unknown
  >,
  bills: { data: undefined, error: null, isPending: false } as Record<
    string,
    unknown
  >,
}));

vi.mock("@/lib/home/ReturnVisitProvider", () => ({
  useReturnVisit: () => ({ promoted: state.promoted }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [{ myAccess: state.access }] } }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: state.access === "viewer",
    canWrite: !(state.access === "viewer"),
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: () => ({
    data: { transactions: state.transactions, total: 0 },
    error: state.latestError,
    isPending: false,
    refetch: () => {},
  }),
}));
vi.mock("@/lib/api/account/useAccountsCashflow", () => ({
  default: () => state.daily,
}));
vi.mock("@/lib/api/recurring/useRecurringOccurrences", () => ({
  default: () => state.bills,
}));
vi.mock("@/lib/api/loan/useLoans", () => ({
  default: () => ({ data: { loans: [] }, error: null, isPending: false }),
}));
vi.mock("@/lib/api/account/useCreditCardSummaries", () => ({
  default: () => ({ data: { creditCards: [] }, error: null, isPending: false }),
}));
vi.mock("@/lib/api/account/useTransactionReviewSummary", () => ({
  default: () => ({ data: state.summary }),
}));

afterEach(() => {
  cleanup();
  setStoredPrivacyMode(false);
  state.summary = undefined;
  state.promoted = false;
  state.access = "write";
  state.transactions = [];
  state.latestError = null;
  state.daily = { data: undefined, error: null, isPending: false };
  state.bills = { data: undefined, error: null, isPending: false };
  vi.useRealTimers();
});

const transaction = (fields: Partial<Transaction>): Transaction =>
  ({
    transactionKey: 1,
    transactionDate: "2026-11-02T10:00:00.000Z",
    accountKey: {
      accountKey: 1,
      accountName: "Current",
      currencyKey: { code: "EUR" },
    },
    settlementAmount: -25,
    settlementCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -25,
    appuserCurrencyKey: { code: "EUR" },
    balance: 0,
    appuserCurrencyBalance: 0,
    appuserTransactionCategories: [],
    description: "Groceries",
    descriptionDirty: "Groceries",
    reviewed: true,
    hidden: false,
    fxStatus: "exact",
    ...fields,
  }) as Transaction;

function renderSection({
  hidden = false,
  member = null,
  hideEmpty = false,
}: { hidden?: boolean; member?: number | null; hideEmpty?: boolean } = {}) {
  if (hidden) setStoredPrivacyMode(true);
  const section = (
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...homeMessages, ...categoriesMessages }}
    >
      <LatestTransactionsSection member={member} hideEmpty={hideEmpty} aside={<p>Budget</p>} />
    </NextIntlClientProvider>
  );
  return render(
    hidden ? <WithPrivacyMode hidden>{section}</WithPrivacyMode> : section,
  );
}

const rowOf = (description: string) =>
  screen.getByText(description).closest("li")!;

test("each latest transaction shows how it was converted", () => {
  state.transactions = [
    transaction({ transactionKey: 1, description: "Groceries" }),
    transaction({
      transactionKey: 2,
      description: "Tokyo hotel",
      settlementAmount: -10000,
      settlementCurrencyKey: { code: "JPY" as never },
      appuserSettlementAmount: null,
      fxStatus: "missing",
    }),
    transaction({
      transactionKey: 3,
      description: "New York taxi",
      settlementAmount: -40,
      settlementCurrencyKey: { code: "USD" },
      appuserSettlementAmount: -36,
      fxStatus: "provisional",
      fxRateDate: "2026-10-20",
    }),
  ];

  renderSection();

  const groceries = rowOf("Groceries");
  assert.match(groceries.textContent ?? "", /€25\.00/);
  assert.equal(within(groceries).queryByRole("button"), null);

  const hotel = rowOf("Tokyo hotel");
  assert.match(hotel.textContent ?? "", /¥10,000/);
  assert.ok(within(hotel).getByRole("button", { name: /^Not converted\./ }));

  const taxi = rowOf("New York taxi");
  assert.match(taxi.textContent ?? "", /€36\.00/);
  assert.match(
    within(taxi)
      .getByRole("button", { name: /^Estimated\./ })
      .getAttribute("aria-label") ?? "",
    /Oct 20, 2026/,
  );
});

test("shows how many transactions await review, the amount at stake and the way in", () => {
  state.transactions = [transaction({})];
  state.summary = { count: 12, currency: "EUR", totalAbs: 1240 };

  renderSection();

  const summary = screen.getByText(/12 transactions to review/);
  assert.match(summary.textContent ?? "", /€1,240\.00 in total/);
  assert.equal(
    screen.getByRole("link", { name: "Review now" }).getAttribute("href"),
    "/accounts/transactions/review",
  );
});

test.each(["viewer", "read"])("losing edit access (%s) removes cached review totals but keeps transactions", access => {
  state.transactions = [transaction({})];
  state.summary = { count: 1, currency: "EUR", totalAbs: 25 };
  state.access = access;
  renderSection();
  assert.ok(screen.getByText("Groceries"));
  assert.equal(screen.queryAllByRole("link", { name: "Review now" }).length, 0);
  assert.equal(screen.queryByText(/in total/), null);
});

test("the ordinary review link steps aside only while a promoted action is visible", () => {
  state.transactions = [transaction({})];
  state.summary = { count: 1, currency: "EUR", totalAbs: 25 };
  for (const phase of ["pending", "shown", null] as const) {
    state.promoted = phase === "shown";
    const view = renderSection({ hidden: true });
    assert.equal(screen.queryAllByRole("link", { name: "Review now" }).length, phase === "shown" ? 0 : 1);
    view.unmount();
  }
});

test("says nothing of reviews when none is waiting", () => {
  state.transactions = [transaction({})];
  state.summary = { count: 0, currency: "EUR", totalAbs: 0 };

  renderSection();

  assert.equal(screen.queryByRole("link", { name: "Review now" }), null);
});

test("shows no review status at all for an account with no transactions", () => {
  state.transactions = [];
  state.summary = { count: 0, currency: "EUR", totalAbs: 0 };

  renderSection();

  assert.equal(screen.queryByRole("link", { name: "Review now" }), null);
});

test("shows no review status for an account with only an opening balance", () => {
  state.transactions = [
    transaction({ description: "Initial balance", transactionKey: -4 }),
  ];
  state.summary = { count: 1, currency: "EUR", totalAbs: 10 };

  renderSection();

  assert.equal(screen.queryByRole("link", { name: "Review now" }), null);
});

test("masks the amount at stake in privacy mode, but not the count", () => {
  state.transactions = [transaction({})];
  state.summary = { count: 3, currency: "EUR", totalAbs: 1240 };

  renderSection({ hidden: true });

  const text = screen.getByText(/3 transactions to review/).textContent ?? "";
  assert.match(text, /3 transactions to review/);
  assert.ok(text.includes("•"), text);
  assert.ok(!text.includes("1,240"), text);
});

const bill = {
  currency: "EUR",
  date: "2026-11-10T00:00:00.000Z",
  expectedAmount: 35,
  name: "Internet",
  seriesKey: 3,
  status: "projected",
};

function november5() {
  vi.useFakeTimers({ now: new Date(2026, 10, 5, 12), toFake: ["Date"] });
  state.transactions = [transaction({})];
  state.daily = {
    data: {
      cashflow: [
        {
          amount: 1975,
          date: "2026-11-02T00:00:00.000Z",
          expenses: 25,
          income: 2000,
          savingsRate: null,
        },
      ],
      completeness: { currencyCode: "EUR", isComplete: true },
    },
    error: null,
    isPending: false,
  };
  state.bills = { data: { items: [bill] }, error: null, isPending: false };
}

test("the days read out what moved and what is still to pay", () => {
  november5();
  renderSection();

  assert.deepEqual(
    within(screen.getByRole("list", { name: "Money in and out by day" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent),
    ["November 2: €2,000 in, €25 out", "November 10: €35 to pay"],
  );
  assert.match(
    screen.getByRole("region", { name: "Coming up" }).textContent ?? "",
    /Internet.*€35\.00/,
  );
});

test("a source that fails is said, not shown as nothing to pay", () => {
  november5();
  state.bills = { data: undefined, error: new Error("boom"), isPending: false };
  renderSection();

  const next = screen.getByRole("region", { name: "Coming up" }).textContent;
  assert.match(next ?? "", /Some upcoming payments didn’t load/);
  assert.doesNotMatch(next ?? "", /Nothing due/);
});

test("one member's view leaves out the household's bills", () => {
  november5();
  renderSection({ member: 4 });

  assert.equal(screen.queryByRole("region", { name: "Coming up" }), null);
  assert.doesNotMatch(document.body.textContent ?? "", /to pay|To pay/);
});

test("privacy mode hides the timeline's figures", () => {
  november5();
  renderSection({ hidden: true });

  assert.doesNotMatch(document.body.textContent ?? "", /2,000|€25|€35/);
});

test("the section beside it stays when the transactions fail to load", () => {
  state.latestError = new Error("boom");
  renderSection();

  assert.ok(screen.getByText("Budget"));
});

test("days with only unconverted amounts say so, with nothing to draw", () => {
  november5();
  state.bills = { data: { items: [] }, error: null, isPending: false };
  state.daily = {
    data: {
      cashflow: [],
      completeness: {
        currencyCode: "EUR",
        isComplete: false,
        unconvertedCurrencies: ["USD"],
        unconvertedTransactions: 1,
      },
    },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.match(
    screen.getByRole("note").textContent ?? "",
    /1 transaction in USD is left out/,
  );
});

/** November 5 with its list, and no money that moved or is due in the chart's days. */
function quietDays() {
  november5();
  state.bills = { data: { items: [] }, error: null, isPending: false };
  state.daily = {
    data: {
      cashflow: [],
      completeness: { currencyCode: "EUR", isComplete: true },
    },
    error: null,
    isPending: false,
  };
}
const headings = () =>
  screen.getAllByRole("heading").map((heading) => heading.textContent);

test("days with nothing to draw leave the Cash flow heading out and keep the lists", () => {
  quietDays();
  renderSection();

  assert.deepEqual(headings(), ["Up to today", "Coming up"]);
  assert.ok(screen.getByText("Groceries"));
  assert.ok(screen.getByText("Budget"));
});

test.each([
  ["its days load", () => (state.daily = { ...state.daily, data: undefined, isPending: true })],
  ["its days failed to load", () => (state.daily = { ...state.daily, data: undefined, error: new Error("boom") })],
  ["the bills still load", () => (state.bills = { data: undefined, error: null, isPending: true })],
])("the Cash flow heading stays while %s", (_, change) => {
  quietDays();
  change();
  renderSection();

  assert.equal(headings()[0], "Cash flow");
  assert.ok(headings().includes("Up to today"));
});

test("payments past the sixth are counted and can be shown", async () => {
  november5();
  vi.useRealTimers();
  const soon = new Date();
  soon.setDate(soon.getDate() + 3);
  state.bills = {
    data: {
      items: Array.from({ length: 8 }, (_, index) => ({
        ...bill,
        date: soon.toISOString(),
        name: `Bill ${index}`,
        seriesKey: index,
      })),
    },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.equal(screen.queryByText("Bill 7"), null);
  await userEvent.click(screen.getByRole("button", { name: "2 more" }));
  assert.ok(screen.getByText("Bill 7"));
});

test("first Home keeps the budget alongside a missing transaction list without another empty prompt", () => {
  state.transactions = [];
  renderSection({ hideEmpty: true });
  assert.equal(document.getElementById("latest-heading"), null);
  screen.getByText("Budget");
});
