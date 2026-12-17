// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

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
  offline: null as null | {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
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
  default: () => ({ data: { items: [] } }),
}));
vi.mock("@/lib/api/recurring/useRecurringSummary", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/api/recurring/useRecurringOccurrences", () => ({
  default: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/lib/api/recurring/useRecurringMutations", () => ({
  useConfirmRecurring: () => ({ mutateAsync: vi.fn() }),
  useDismissRecurring: () => ({ mutateAsync: vi.fn() }),
  useUpdateRecurring: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/components/recurring/RecurringNoAccountsEmptyState", () => ({
  RecurringNoAccountsEmptyState: ({
    onAddAccount,
  }: {
    onAddAccount: () => void;
  }) => (
    <button type="button" onClick={onAddAccount}>
      Add account
    </button>
  ),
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
  h.accounts = { accounts: [] };
  h.previewCurrency = null;
  h.push.mockReset();
  h.offline = null;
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
