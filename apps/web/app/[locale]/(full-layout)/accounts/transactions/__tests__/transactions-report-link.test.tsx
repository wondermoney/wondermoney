// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { DateRange } from "react-day-picker";
import { afterEach, beforeEach, test, vi } from "vitest";

import {
  parseTransactionReportScope,
  type TransactionReportScope,
  transactionReportScopeHref,
} from "@/lib/account/transaction-report-scope";
import {
  type TransactionListFilter,
  transactionSelectionFilter,
} from "@/lib/api/account/useTransactions";

import commonMessages from "../../../../../../messages/en/common.json";
import transactionMessages from "../../../../../../messages/en/transactions.json";
import AccountsTransactionsClient from "../transactions-client";

/*
 * A report's link opens the list of exactly the rows its figure counts, so the requests the page
 * sends carry the link's own instants and calendar until the person picks another range.
 */

const h = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/lib/api/api", () => ({ default: { get: h.get } }));
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/household/useMemberFilter", () => ({
  useMemberFilter: () => ({ memberKeys: undefined }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: [{ accountKey: 1, accountName: "Daily" }] },
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    data: { categories: [], transactionTypes: [] },
    isLoading: false,
  }),
}));
const day = (date?: Date) =>
  date ? `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}` : "";
// The table has its own tests; here it shows the range its date filter is given, what a bulk
// change would select, and picks another range as the calendar does.
vi.mock("@/components/account/AccountTransactionsTable", () => ({
  default: (props: {
    footerActions?: React.ReactNode;
    selectionFilter?: TransactionListFilter;
    transactionDateRange?: DateRange;
    setTransactionDateRange?: (range?: DateRange) => void;
  }) => (
    <section>
      <p data-testid="days">
        {day(props.transactionDateRange?.from)} to{" "}
        {day(props.transactionDateRange?.to)}
      </p>
      <p data-testid="selection">
        {props.selectionFilter
          ? JSON.stringify(transactionSelectionFilter(props.selectionFilter))
          : null}
      </p>
      {props.footerActions}
      <button
        type="button"
        onClick={() =>
          props.setTransactionDateRange?.({
            from: new Date(2026, 4, 1),
            to: new Date(2026, 4, 31),
          })
        }
      >
        Pick May
      </button>
    </section>
  ),
}));
vi.mock("@/components/account/TransactionsLead", () => ({
  TransactionsLead: ({ exactRange }: { exactRange?: object }) => (
    <p data-testid="lead">{JSON.stringify(exactRange ?? null)}</p>
  ),
}));
vi.mock("@/components/account/AccountsFreshness", () => ({
  default: () => null,
}));
vi.mock("@/components/household/MemberFilterSelect", () => ({
  MemberFilterControl: () => null,
}));
vi.mock("@/components/onboarding/AccountsTransactionsOnboarding", () => ({
  AccountsTransactionsOnboarding: () => null,
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: () => null,
}));

beforeEach(() => {
  vi.stubEnv("TZ", "America/New_York");
  h.get.mockImplementation(async () => ({
    data: { nextCursor: "1_1", total: 2, transactions: [{ transactionKey: 1 }] },
  }));
});
afterEach(() => {
  cleanup();
  h.get.mockReset();
  vi.unstubAllEnvs();
});

/** A home insight for July, read at 09:30 in Lisbon on the 20th. */
const INSIGHT: TransactionReportScope = {
  accountKeys: [],
  categoryKeys: ["10"],
  excludeNonSpending: true,
  excludeTransfers: true,
  fromDate: "2026-06-30T23:00:00.000Z",
  merchantKeys: [],
  statuses: [],
  tagKeys: [],
  timezone: "Europe/Lisbon",
  toDate: "2026-07-20T08:30:00.000Z",
};

const paramsOf = (href: string) =>
  Object.fromEntries(new URL(href, "https://app.example").searchParams);

/** Opens the page at an address, as its server component does. */
function open(params: Record<string, string>) {
  const reportScope = parseTransactionReportScope(params);
  assert.ok(reportScope, "the address carries a report's scope");
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider locale="en" messages={{ ...commonMessages, ...transactionMessages }}>
        <AccountsTransactionsClient
          serverRenderedAt={Date.now()}
          initialAccountsData={{ accounts: [] } as never}
          initialTransactionsData={{ transactions: [] } as never}
          initialAnyTransactionsData={
            { transactions: [{ transactionKey: 1 }] } as never
          }
          initialConfigsData={{} as never}
          defaultDateRange={{
            from: new Date(2026, 9, 1),
            to: new Date(2026, 11, 1),
          }}
          reportScope={reportScope}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** The parameters of every list request sent so far, without the "any transaction" one. */
const requests = () =>
  h.get.mock.calls
    .map(([, config]) => config.params as Record<string, unknown>)
    .filter((params) => params.limit !== 1);
const rangeOf = (params: Record<string, unknown> | undefined) => [
  params?.fromDate,
  params?.toDate,
  params?.timezone,
];

const shown = (testId: string) =>
  JSON.parse(screen.getByTestId(testId).textContent ?? "") as Record<
    string,
    unknown
  >;

const INSIGHT_RANGE = [INSIGHT.fromDate, INSIGHT.toDate, "Europe/Lisbon"];

test("the list asks for the link's own instants on its own calendar, on every page and for a bulk change", async () => {
  open(paramsOf(transactionReportScopeHref(INSIGHT)));

  await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
  await waitFor(() => assert.equal(requests().length, 2));

  assert.equal(requests()[1]?.cursor, "1_1");
  assert.deepEqual(requests().map(rangeOf), [INSIGHT_RANGE, INSIGHT_RANGE]);
  const selection = shown("selection");
  assert.deepEqual(rangeOf(selection), INSIGHT_RANGE);
  // The money in and out above the list is of the same range.
  assert.deepEqual(rangeOf(shown("lead")), INSIGHT_RANGE);
  // Only parameters the API knows: a bulk change refuses any other.
  assert.deepEqual(Object.keys(selection).sort(), [
    "categoryKeys",
    "excludeNonSpending",
    "excludeTransfers",
    "fromDate",
    "includeHidden",
    "timezone",
    "toDate",
  ]);
});

test("a bulk change of every matching row keeps to the merchant being filtered", () => {
  assert.equal(
    transactionSelectionFilter({ merchantSearch: "Lisboa" }).merchantSearch,
    "Lisboa",
  );
});

test("a link with no statuses asks for none, so rows with no status are listed", async () => {
  open(paramsOf(transactionReportScopeHref(INSIGHT)));

  await waitFor(() => assert.equal(requests().length, 1));
  assert.equal(requests()[0]?.statuses, undefined);
  assert.equal(requests()[0]?.excludeTransfers, true);
});

test("the date filter shows the link's days on its own calendar", async () => {
  open(paramsOf(transactionReportScopeHref(INSIGHT)));

  const days = await screen.findByTestId("days");
  assert.equal(days.textContent, "2026-7-1 to 2026-7-20");
});

test("a range the person picks is whole days on their own calendar", async () => {
  open(paramsOf(transactionReportScopeHref(INSIGHT)));
  await userEvent.click(await screen.findByRole("button", { name: "Pick May" }));

  await waitFor(() =>
    assert.deepEqual(rangeOf(requests().at(-1)), [
      "2026-05-01T04:00:00.000Z",
      "2026-06-01T03:59:59.999Z",
      "America/New_York",
    ]),
  );
  assert.equal(screen.getByTestId("lead").textContent, "null");
});

test("an address with plain days still asks for whole days, and one saved without a calendar uses the viewer's", async () => {
  const saved = { excludeTransfers: "true", statuses: "BOOKED" };
  open({ ...saved, fromDate: "2026-07-02", toDate: "2026-07-31" });
  await waitFor(() => assert.equal(requests().length, 1));
  // As before: a plain day is read at UTC midnight, then widened to the viewer's day.
  assert.deepEqual(rangeOf(requests()[0]), [
    "2026-07-01T04:00:00.000Z",
    "2026-07-31T03:59:59.999Z",
    "America/New_York",
  ]);
  cleanup();

  open({ ...saved, fromDate: "2026-07-01T04:00:00.000Z", toDate: "2026-07-20T15:00:00.000Z" });
  await waitFor(() => assert.equal(requests().length, 2));
  assert.deepEqual(rangeOf(requests()[1]), [
    "2026-07-01T04:00:00.000Z",
    "2026-07-20T15:00:00.000Z",
    "America/New_York",
  ]);
});

test("first spending review requests only uncategorized outgoing spending for the original period", async () => {
  open(paramsOf(transactionReportScopeHref({
    ...INSIGHT, categoryKeys: ["__uncategorized__"], direction: "out",
  })));
  await screen.findByRole("heading", { name: "Review uncategorized spending" });
  screen.getByRole("link", { name: "Show all transactions" });
  assert.equal(screen.getByTestId("days").textContent, "2026-7-1 to 2026-7-20");
  const [request] = requests();
  assert.ok(request);
  assert.deepEqual(rangeOf(request), [INSIGHT.fromDate, INSIGHT.toDate, INSIGHT.timezone]);
  assert.equal(request.categoryKeys, "__uncategorized__");
  assert.equal(request.direction, "out");
  assert.equal(request.excludeTransfers, true);
  assert.equal(request.excludeNonSpending, true);
});
