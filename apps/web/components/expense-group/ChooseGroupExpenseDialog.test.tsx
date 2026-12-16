// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import enCommon from "../../messages/en/common.json";
import enExpenseGroups from "../../messages/en/expense-groups.json";
import { ChooseGroupExpenseDialog } from "./ChooseGroupExpenseDialog";

const accounts = vi.hoisted(() => ({ refetch: vi.fn() }));

vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ error: new Error("Offline"), isError: true, isPending: false, refetch: accounts.refetch }),
}));

vi.mock("@/lib/api/account/useTransactions", () => ({
  useInfiniteTransactions: () => ({
    data: {
      transactions: [{
        accountKey: { accountKey: 3, accountName: "Shared account" },
        description: "Groceries",
        settlementAmount: -25,
        settlementCurrencyKey: { code: "EUR" },
        transactionDate: "2026-03-05T00:00:00Z",
        transactionKey: 12,
      }],
    },
    isPending: false,
  }),
}));

vi.mock("@/lib/api/category/useCategories", () => ({ default: () => ({}) }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

afterEach(cleanup);

test("waits for account access information before offering transactions to share", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...enCommon, ...enExpenseGroups }} timeZone="UTC">
      <ChooseGroupExpenseDialog group={{
        archived: false,
        createdAt: "2026-03-01T00:00:00Z",
        currencyCode: "EUR",
        expenseGroupKey: 1,
        members: [],
        name: "Household",
        yourBalances: [],
      }} onClose={() => {}} />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByRole("button", { name: /Groceries/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: enCommon["try-again"] }));
  expect(accounts.refetch).toHaveBeenCalledOnce();
});
