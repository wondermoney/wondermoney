// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, test, vi } from "vitest";

import { FAR_ZONES, inTimeZone } from "@/lib/utils/time-zone-test-utils";

import enCommon from "../../messages/en/common.json";
import enExpenseGroups from "../../messages/en/expense-groups.json";
import { ChooseGroupExpenseDialog } from "./ChooseGroupExpenseDialog";

const queries = vi.hoisted(() => ({
  accountError: true,
  fetchNextPage: vi.fn(),
  nextPageError: false,
  refetchAccounts: vi.fn(),
  refetchTransactions: vi.fn(),
}));

vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: queries.accountError ? undefined : { accounts: [] },
    error: new Error("Offline"),
    isError: queries.accountError,
    isPending: false,
    refetch: queries.refetchAccounts,
  }),
}));

vi.mock("@/lib/api/account/useTransactions", () => ({
  useInfiniteTransactions: () => ({
    data: {
      transactions: [
        {
          accountKey: { accountKey: 3, accountName: "Shared account" },
          description: "Groceries",
          editedSettlementAmount: -19,
          settlementAmount: -25,
          settlementCurrencyKey: { code: "EUR" },
          transactionDate: "2026-03-05T00:00:00Z",
          transactionKey: 12,
        },
      ],
    },
    error: queries.nextPageError ? new Error("Offline") : null,
    fetchNextPage: queries.fetchNextPage,
    hasNextPage: true,
    isError: queries.nextPageError,
    isFetchNextPageError: queries.nextPageError,
    isPending: false,
    refetch: queries.refetchTransactions,
  }),
}));

vi.mock("@/lib/api/category/useCategories", () => ({ default: () => ({}) }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queries.accountError = true;
  queries.nextPageError = false;
});

function renderPicker() {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enExpenseGroups }}
      timeZone="UTC"
    >
      <ChooseGroupExpenseDialog
        group={{
          archived: false,
          createdAt: "2026-03-01T00:00:00Z",
          currencyCode: "EUR",
          expenseGroupKey: 1,
          members: [],
          name: "Household",
          yourBalances: [],
        }}
        onClose={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

test("waits for account access information before offering transactions to share", async () => {
  renderPicker();
  expect(screen.queryByRole("button", { name: /Groceries/ })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: enCommon["try-again"] }),
  );
  expect(queries.refetchAccounts).toHaveBeenCalledOnce();
});

test("shows the amount that will actually be shared after a transaction edit", () => {
  queries.accountError = false;
  renderPicker();

  expect(
    screen.getByRole("button", { name: /Groceries/ }).textContent,
  ).toContain("19.00");
});

test("keeps loaded transactions selectable and retries the failed page", async () => {
  queries.accountError = false;
  queries.nextPageError = true;
  renderPicker();

  expect(screen.getByRole("button", { name: /Groceries/ })).toHaveProperty(
    "disabled",
    false,
  );
  await userEvent.click(
    screen.getByRole("button", { name: enCommon["try-again"] }),
  );
  expect(queries.fetchNextPage).toHaveBeenCalledOnce();
  expect(queries.refetchTransactions).not.toHaveBeenCalled();
});

describe.each(FAR_ZONES)("in %s", (zone) => {
  inTimeZone(zone);

  test("a date with no time shows on its own day", () => {
    queries.accountError = false;
    renderPicker();
    expect(
      screen.getByRole("button", { name: /Groceries/ }).textContent,
    ).toContain("Mar 5");
  });
});
