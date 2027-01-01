// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import { inspectionViewport } from "@/lib/analytics/inspection-test-utils";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import type { GetRecurringOccurrencesResponse } from "@/lib/api/recurring/useRecurringOccurrences";
import type { RecurringSummary } from "@/lib/api/recurring/useRecurringSummary";
import { writePrivacyMode } from "@/lib/privacy/privacy-mode-store";

import germanMessages from "../../../../../../messages/de/common.json";
import commonMessages from "../../../../../../messages/en/common.json";
import RecurringClient from "../recurring-client";

/*
 * Recurring, with no account yet, leads to adding one. An account added by hand opens on its own
 * page, which offers its first transactions; when the account list cannot tell which account is
 * new, the person stays on Recurring with the dialog's toast.
 */

type Created = { accountKey: number } | null;

const h = vi.hoisted(() => ({
  accounts: { accounts: [] } as Record<string, unknown>,
  previewCurrency: null as null | string | undefined,
  push: vi.fn(),
  track: vi.fn(),
  confirm: vi.fn(),
  dismiss: vi.fn(),
  update: vi.fn(),
  items: [] as RecurringItem[],
  summary: undefined as Partial<RecurringSummary> | undefined,
  occurrences: undefined as GetRecurringOccurrencesResponse | undefined,
  calendarError: null as Error | null,
  retryCalendar: vi.fn(),
  editing: null as null | string,
  isViewer: false,
  householdLoading: false,
  offline: null as null | {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
  },
}));

vi.mock("@/lib/analytics/useInspectionScope", () => ({ useInspectionScope: () => "reader" }));
vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.isViewer,
    canWrite: !h.isViewer && !h.householdLoading,
  }),
}));
vi.mock("@/components/recurring/RecurringEditSheet", () => ({
  RecurringEditSheet: ({ item }: { item: RecurringItem }) => {
    h.editing = item.displayName;
    return null;
  },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn() }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: h.accounts }),
}));
vi.mock("@/components/recurring/RecurringDetectionEmptyState", () => ({
  RecurringDetectionEmptyState: ({
    currencyCode,
  }: {
    currencyCode?: string;
  }) => {
    h.previewCurrency = currencyCode;
    return null;
  },
}));
vi.mock("@/lib/api/recurring/useRecurringItems", () => ({
  default: () => ({ data: { items: h.items } }),
}));
vi.mock("@/lib/api/recurring/useRecurringSummary", () => ({
  default: () => ({ data: h.summary }),
}));
vi.mock("@/lib/api/recurring/useRecurringOccurrences", () => ({
  default: () => ({
    data: h.occurrences,
    isLoading: false,
    isError: h.calendarError !== null,
    error: h.calendarError,
    refetch: h.retryCalendar,
  }),
}));
vi.mock("@/lib/api/recurring/useRecurringMutations", () => ({
  useConfirmRecurring: () => ({ mutateAsync: h.confirm }),
  useDismissRecurring: () => ({ mutateAsync: h.dismiss }),
  useUpdateRecurring: () => ({ mutateAsync: h.update }),
}));
vi.mock("@/components/recurring/RecurringNoAccountsEmptyState", () => ({
  RecurringNoAccountsEmptyState: ({
    currencyCode,
    onAddAccount,
  }: {
    currencyCode?: string;
    onAddAccount: () => void;
  }) => {
    h.previewCurrency = currencyCode;
    return (
      <button type="button" onClick={onAddAccount}>
        Add account
      </button>
    );
  },
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: ({
    isOpen,
    onAddOfflineAccountClick,
  }: {
    isOpen: boolean;
    onAddOfflineAccountClick: () => void;
  }) =>
    isOpen ? (
      <button type="button" onClick={onAddOfflineAccountClick}>
        Manual account
      </button>
    ) : null,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: (props: {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
  }) => {
    h.offline = props;
    return null;
  },
}));

afterEach(() => {
  cleanup();
  writePrivacyMode(false);
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  h.accounts = { accounts: [] };
  h.previewCurrency = null;
  h.items = [];
  h.summary = undefined;
  h.occurrences = undefined;
  h.calendarError = null;
  h.retryCalendar.mockClear();
  h.editing = null;
  h.isViewer = false;
  h.householdLoading = false;
  h.push.mockReset();
  h.track.mockReset();
  h.confirm.mockReset();
  h.dismiss.mockReset();
  h.offline = null;
});

function renderCalendar(fromBudget = false, locale: "de" | "en" = "en") {
  h.accounts = {
    accounts: [
      { accountKey: 1, accountName: "Daily account", myAccess: "read" },
    ],
  };
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "de" ? germanMessages : commonMessages}
      timeZone="UTC"
    >
      <RecurringClient
        fromBudget={fromBudget}
        serverRenderedAt={0}
        initialAccountsData={h.accounts as never}
        initialRecurringItemsData={{ items: h.items }}
        initialRecurringSummaryData={{} as never}
        referenceTime={new Date(2026, 0, 15, 12).getTime()}
      />
    </NextIntlClientProvider>,
  );
}

test("shows scheduled card installments even without any recurring series", () => {
  h.occurrences = {
    items: [],
    installments: [
      {
        amount: 40,
        currency: "EUR",
        date: "2026-01-15",
        installmentCount: 6,
        installmentNumber: 2,
        installmentPlanKey: 9,
        name: "Laptop plan",
        status: "projected",
      },
    ],
  };
  renderCalendar();
  assert.ok(screen.getAllByText("Laptop plan").length > 0);
});

test("a German phrase keeps the capital of its nouns: only its first word goes small", () => {
  h.items = [
    {
      recurringSeriesKey: 7,
      type: "bill",
      status: "confirmed",
      source: "detected",
      confidenceScore: 100,
      displayName: "Miete",
      normalizedMerchantKey: "miete",
      cadence: "biweekly",
      cadenceConfidence: 100,
      amountType: "fixed",
      occurrenceCount: 3,
      accountKey: { accountKey: 1 },
      currency: { currencyKey: 2, code: "EUR" },
      expectedAmount: 19,
      nextExpectedAt: "2026-01-20T00:00:00.000Z",
    },
  ];
  const view = renderCalendar(false, "de");
  assert.match(view.container.textContent ?? "", /Rechnung, alle zwei Wochen/);
  assert.match(view.container.textContent ?? "", /Rechnung, ohne Kategorie/);
});

test("keeps charges with no currency out of the known-currency monthly total", () => {
  h.items = [
    {
      recurringSeriesKey: 7,
      type: "bill",
      status: "confirmed",
      source: "detected",
      confidenceScore: 100,
      displayName: "Rent",
      normalizedMerchantKey: "rent",
      cadence: "monthly",
      cadenceConfidence: 100,
      amountType: "fixed",
      occurrenceCount: 3,
    },
  ];
  const amounts = (amount: number) => ({
    count: 1,
    monthlyMinTotal: amount,
    monthlyMaxTotal: amount,
    monthlyTotal: amount,
  });
  h.summary = {
    monthlyMinTotal: 150,
    monthlyMaxTotal: 150,
    needsReviewCount: 0,
    currencyTotals: { EUR: amounts(100), unknown: amounts(50) },
  };
  const view = renderCalendar();
  assert.ok(screen.getByText("Currency unavailable"));
  assert.match(view.container.textContent ?? "", /€100\.00/);
  assert.doesNotMatch(view.container.textContent ?? "", /€150\.00/);
});

test("keeps a charge with no currency out of the other charges' currency", () => {
  const charge = (recurringSeriesKey: number, expectedAmount: number) => ({
    recurringSeriesKey,
    type: "bill" as const,
    status: "confirmed" as const,
    source: "detected" as const,
    confidenceScore: 100,
    displayName: `Charge ${recurringSeriesKey}`,
    normalizedMerchantKey: `charge-${recurringSeriesKey}`,
    cadence: "monthly" as const,
    cadenceConfidence: 100,
    amountType: "fixed" as const,
    occurrenceCount: 3,
    expectedAmount,
  });
  const amounts = (amount: number, count: number) => ({
    count,
    monthlyMinTotal: amount,
    monthlyMaxTotal: amount,
    monthlyTotal: amount,
  });
  h.items = [
    { ...charge(1, 100), currency: { currencyKey: 1, code: "USD" } },
    charge(2, 50),
    { ...charge(3, 30), status: "candidate" as const, confidenceScore: 40 },
  ];
  h.summary = {
    monthlyMinTotal: 150,
    monthlyMaxTotal: 150,
    needsReviewCount: 1,
    currencyTotals: { USD: amounts(100, 1), unknown: amounts(50, 1) },
  };
  const text = renderCalendar().container.textContent ?? "";
  assert.match(text, /Usually 30 per charge/);
  assert.match(text, /\$100\.00/);
  assert.doesNotMatch(text, /\$(150|130|50|30)\.00/);
  assert.doesNotMatch(text, /€|euro/);

  // The summary failed to load: the charges still stay apart.
  cleanup();
  h.summary = undefined;
  const alone = renderCalendar().container.textContent ?? "";
  assert.match(alone, /\$100\.00/);
  assert.doesNotMatch(alone, /\$(150|130|50|30)\.00/);
});

test("offers retry when the calendar request fails instead of showing an empty day", async () => {
  h.items = [
    {
      recurringSeriesKey: 7,
      type: "bill",
      status: "confirmed",
      source: "detected",
      confidenceScore: 100,
      displayName: "Rent",
      normalizedMerchantKey: "rent",
      cadence: "monthly",
      cadenceConfidence: 100,
      amountType: "fixed",
      occurrenceCount: 3,
    },
  ];
  h.calendarError = new Error("Offline");
  renderCalendar();
  assert.equal(
    screen.queryByText(commonMessages.recurring.calendarEmptyDay),
    null,
  );
  await userEvent.click(
    screen.getByRole("button", { name: commonMessages["try-again"] }),
  );
  assert.equal(h.retryCalendar.mock.calls.length, 1);
});

async function addManualAccount() {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <RecurringClient
        serverRenderedAt={0}
        initialAccountsData={{ accounts: [] } as never}
        initialRecurringItemsData={{ items: [] } as never}
        initialRecurringSummaryData={{} as never}
        referenceTime={Date.UTC(2026, 0, 15)}
      />
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Add account" }));
  await userEvent.click(screen.getByRole("button", { name: "Manual account" }));
  assert.equal(h.offline?.isOpen, true);
}

test("recurring with no accounts: an account added by hand opens on its own page", async () => {
  await addManualAccount();

  await act(() => h.offline!.onSuccess!({ accountKey: 8 }));
  assert.deepEqual(h.push.mock.calls, [["/accounts/8"]]);
});

test("recurring with no accounts: an account the list cannot single out leaves the page as it is", async () => {
  await addManualAccount();

  await act(() => h.offline!.onSuccess!(null));
  assert.deepEqual(h.push.mock.calls, []);
});

test("before anything recurring is found, the sample payments are in the viewer's own currency", () => {
  // The first account is a partner's, in EUR; the viewer keeps USD, which the list names.
  h.accounts = {
    accounts: [
      {
        accountKey: 1,
        currencyKey: { code: "EUR" },
        accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
      },
    ],
    currencyCode: "USD",
  };
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <RecurringClient
        serverRenderedAt={0}
        initialAccountsData={h.accounts as never}
        initialRecurringItemsData={{ items: [] } as never}
        initialRecurringSummaryData={{} as never}
        referenceTime={Date.UTC(2026, 0, 15)}
      />
    </NextIntlClientProvider>,
  );

  assert.equal(h.previewCurrency, "USD");
});

test("with no account at all, the sample payments are in the viewer's own currency too", () => {
  h.previewCurrency = undefined;
  h.accounts = { accounts: [], currencyCode: "USD" };
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <RecurringClient
        serverRenderedAt={0}
        initialAccountsData={h.accounts as never}
        initialRecurringItemsData={{ items: [] } as never}
        initialRecurringSummaryData={{} as never}
        referenceTime={Date.UTC(2026, 0, 15)}
      />
    </NextIntlClientProvider>,
  );

  assert.equal(h.previewCurrency, "USD");
});

test("only successful queue decisions from Budgets count as completed reviews", async () => {
  h.items = [
    {
      recurringSeriesKey: 7,
      type: "bill",
      status: "candidate",
      source: "detected",
      confidenceScore: 80,
      displayName: "Rent",
      normalizedMerchantKey: "rent",
      cadence: "monthly",
      cadenceConfidence: 100,
      amountType: "fixed",
      occurrenceCount: 3,
    },
  ];
  const confirm = () =>
    userEvent.click(screen.getByRole("button", { name: "Confirm Rent" }));
  const regular = renderCalendar();
  await confirm();
  regular.unmount();
  renderCalendar(true);
  h.confirm.mockRejectedValueOnce(new Error("unavailable"));
  await confirm();
  assert.equal(h.track.mock.calls.length, 0);
  await confirm();
  await userEvent.click(
    screen.getByRole("button", { name: "Not recurring: Rent" }),
  );
  const completed = [
    "in_app_nudge_interacted",
    { nudge: "recurring_review", action: "completed" },
  ];
  assert.deepEqual(h.track.mock.calls, [completed, completed]);
});

test("inspects a confirmed series by keyboard, closes on privacy mode and dismisses only this charge", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const change = {
    currency: "EUR",
    id: "a".repeat(64),
    latest: { amount: 22, date: "2026-01-01T00:00:00.000Z" },
    previous: { amount: 20, date: "2025-12-01T00:00:00.000Z" },
  };
  const series: RecurringItem = {
    recurringSeriesKey: 9,
    type: "bill",
    status: "confirmed",
    source: "detected",
    confidenceScore: 100,
    displayName: "Internet",
    normalizedMerchantKey: "internet",
    cadence: "monthly",
    cadenceConfidence: 100,
    amountType: "fixed",
    occurrenceCount: 6,
    accountKey: { accountKey: 1 },
    currency: { currencyKey: 2, code: "EUR" },
    expectedAmount: 19,
    chargeChange: change,
  };
  const visible = inspectionViewport();
  h.items = [series];
  const view = renderCalendar();
  const review = screen.getByRole("region", { name: "Payment amount changed" });
  assert.match(
    review.textContent ?? "",
    /Jan 1, 2026.*€22\.00.*Dec 1, 2025.*€20\.00/,
  );
  const open = screen.getByRole("button", { name: "View series" });
  assert.deepEqual(h.track.mock.calls, []);
  visible(open.parentElement!);
  open.focus();
  await userEvent.keyboard("{Enter}");
  const details = screen.getByRole("dialog", { name: "Internet" });
  assert.match(details.textContent ?? "", /Daily account · Bill · Monthly/);
  assert.match(details.textContent ?? "", /Expected amount.*19\.00/);
  const expected = (action: string) => ["in_app_nudge_interacted", { nudge: "recurring_change", action }];
  assert.deepEqual(h.track.mock.calls, ["shown", "clicked"].map(expected));
  const seriesDetails = screen.getByText("Expected amount").closest("dl")!;
  visible(seriesDetails);
  visible(seriesDetails);
  act(() => writePrivacyMode(true));
  visible(seriesDetails);
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByText("View series"), null);
  assert.doesNotMatch(view.container.textContent ?? "", /22\.00/);
  act(() => writePrivacyMode(false));
  await userEvent.click(screen.getByRole("button", { name: "Dismiss change" }));
  assert.equal(screen.queryByText("View series"), null);
  assert.deepEqual(Object.keys(window.localStorage), [
    `wm:charge-change.${change.id}:dismissedUntil`,
  ]);
  assert.equal(h.dismiss.mock.calls.length, 0);
  assert.deepEqual(h.track.mock.calls, ["shown", "clicked", "completed", "shown", "dismissed"].map(expected));
  view.unmount();
  const back = renderCalendar();
  assert.equal(screen.queryByText("View series"), null);
  back.unmount();
  h.items = [{ ...series, chargeChange: { ...change, id: "b".repeat(64) } }];
  renderCalendar();
  assert.ok(screen.getByRole("button", { name: "View series" }));
});

const series = (fields: Partial<RecurringItem>): RecurringItem => ({
  recurringSeriesKey: 1,
  type: "bill",
  status: "confirmed",
  source: "detected",
  confidenceScore: 100,
  displayName: "Rent",
  normalizedMerchantKey: "rent",
  cadence: "monthly",
  cadenceConfidence: 100,
  amountType: "fixed",
  occurrenceCount: 3,
  ...fields,
});

test("a payment can be corrected whatever its state, from the queue and from the list", async () => {
  h.items = [
    series({ recurringSeriesKey: 1, displayName: "Rent" }),
    series({
      recurringSeriesKey: 2,
      displayName: "Gym",
      status: "candidate",
      confidenceScore: 60,
    }),
    series({
      recurringSeriesKey: 3,
      displayName: "Magazine",
      status: "dismissed",
    }),
  ];
  renderCalendar();

  for (const name of ["Rent", "Gym", "Magazine"]) {
    // Below lg the list is cards, from lg a table: both are in the document here.
    await userEvent.click(
      screen.getAllByRole("button", { name: `Edit ${name}` })[0],
    );
    assert.equal(h.editing, name);
  }
});

test("restoring a dismissed payment confirms it, so what was corrected stays", async () => {
  h.items = [series({ displayName: "Magazine", status: "dismissed" })];
  renderCalendar();

  await userEvent.click(
    screen.getAllByRole("button", { name: "Restore Magazine" })[0],
  );
  assert.deepEqual(h.update.mock.calls, [
    [{ recurringSeriesKey: 1, status: "confirmed" }],
  ]);
});

test("a payment of an account shared to view only offers nothing to change", () => {
  h.items = [
    series({ accountKey: { accountKey: 1 } }),
    series({ recurringSeriesKey: 2, displayName: "Gym" }),
    series({
      recurringSeriesKey: 3,
      displayName: "Water",
      status: "candidate",
      confidenceScore: 60,
      accountKey: { accountKey: 1 },
    }),
  ];
  renderCalendar();

  assert.equal(screen.queryAllByRole("button", { name: /Rent$|Water$/ }).length, 0);
  assert.ok(screen.getAllByRole("button", { name: "Edit Gym" }).length > 0);
});

test.each([
  ["a household viewer", { isViewer: true }],
  ["anyone while the household loads", { householdLoading: true }],
])("%s is offered no change to any payment", (_who, access) => {
  Object.assign(h, access);
  h.items = [
    series({}),
    series({
      recurringSeriesKey: 2,
      displayName: "Gym",
      status: "candidate",
      confidenceScore: 60,
    }),
  ];
  renderCalendar();

  assert.equal(
    screen.queryAllByRole("button", {
      name: /^(Edit|Confirm|Not recurring|Mark|Restore)/,
    }).length,
    0,
  );
});
