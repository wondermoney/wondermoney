// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../../messages/en/common.json";
import ReviewTransactionsClient from "../review/review-client";
import AccountsTransactionsClient from "../transactions-client";

/*
 * The transactions page and the review inbox, with no account yet, lead to adding one. An
 * account added by hand opens on its own page, which offers its first transactions; when the
 * account list cannot tell which account is new, the person stays put with the dialog's toast.
 */

type Created = { accountKey: number } | null;

const h = vi.hoisted(() => ({
  push: vi.fn(),
  offline: null as null | {
    isOpen: boolean;
    onSuccess?: (account: Created) => void | Promise<void>;
  },
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn() }),
}));
vi.mock("@/lib/household/useMemberFilter", () => ({
  useMemberFilter: () => ({ memberKeys: undefined }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] }, isLoading: false }),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  ANY_TRANSACTION_REQUEST: { includeHidden: true, limit: 1 },
  default: () => ({ data: { transactions: [] }, isLoading: false }),
  useInfiniteTransactions: () => ({
    data: undefined,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] }, isLoading: false }),
}));
// The chooser offers the manual account; the dialog itself has its own tests.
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
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  h.push.mockReset();
  h.offline = null;
});

const pages = {
  transactions: () => (
    <AccountsTransactionsClient
      serverRenderedAt={0}
      initialAccountsData={{ accounts: [] } as never}
      initialTransactionsData={{ transactions: [] } as never}
      initialAnyTransactionsData={{ transactions: [] } as never}
      initialConfigsData={{} as never}
      defaultDateRange={{ from: new Date(0), to: new Date(0) }}
    />
  ),
  review: () => (
    <ReviewTransactionsClient
      serverRenderedAt={0}
      initialAccountsData={{ accounts: [] } as never}
      initialTransactionsData={{ transactions: [] } as never}
      initialConfigsData={{} as never}
    />
  ),
};

async function addManualAccount(page: keyof typeof pages) {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      {pages[page]()}
    </NextIntlClientProvider>,
  );
  await userEvent.click(
    screen.getByRole("button", { name: commonMessages["add-first-account"] }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Manual account" }));
  assert.equal(h.offline?.isOpen, true);
}

for (const page of ["transactions", "review"] as const) {
  test(`${page} page with no accounts: an account added by hand opens on its own page`, async () => {
    await addManualAccount(page);

    await act(() => h.offline!.onSuccess!({ accountKey: 21 }));
    assert.deepEqual(h.push.mock.calls, [["/accounts/21"]]);
  });

  test(`${page} page with no accounts: an account the list cannot single out leaves the page as it is`, async () => {
    await addManualAccount(page);

    await act(() => h.offline!.onSuccess!(null));
    assert.deepEqual(h.push.mock.calls, []);
  });
}
