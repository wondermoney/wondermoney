// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import commonMessages from "../../messages/en/common.json";
import transactionsMessages from "../../messages/en/transactions.json";
import AccountTransactionsTable from "./AccountTransactionsTable";

const { editMerchant, patch, track } = vi.hoisted(() => ({ editMerchant: vi.fn(), patch: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/analytics/track", () => ({ track }));
vi.mock("@/lib/api/account/useEditTransactionMerchant", () => ({
  default: () => ({ mutateAsync: editMerchant }),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ push: () => {} }),
}));
// Desktop: the table with its actions column (the phone list renders beside it in jsdom).
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => true,
}));
// No network: a query the table or its inspector starts stays pending.
vi.mock("@/lib/api/api", () => {
  const pending = () => new Promise(() => {});
  return {
    default: {
      get: pending,
      post: pending,
      put: pending,
      patch,
      delete: pending,
    },
    getApiUrl: () => "http://api.test",
  };
});
vi.mock("@/lib/api/tag/useTags", () => ({
  default: () => ({ data: { tags: [] } }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { categories: [] }, isLoading: false }),
}));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const row = (
  transactionKey: number,
  accountKey: number,
  description: string,
): Transaction =>
  ({
    transactionKey,
    transactionDate: "2026-11-02T10:00:00.000Z",
    accountKey: {
      accountKey,
      accountName: `Account ${accountKey}`,
      currencyKey: { code: "EUR" },
    },
    settlementAmount: -12,
    settlementCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: -12,
    appuserCurrencyKey: { code: "EUR" },
    balance: 0,
    appuserCurrencyBalance: 0,
    appuserTransactionCategories: [],
    description,
    descriptionDirty: description.toUpperCase(),
    reviewed: true,
    hidden: false,
    fxStatus: "exact",
  }) as Transaction;

function renderTable(
  readOnlyAccountKeys?: ReadonlySet<number>,
  transactions = [row(1, 3, "Groceries"), row(2, 4, "Rent")],
  spendingReview = false,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...transactionsMessages }}
      >
        <AccountTransactionsTable
          transactions={transactions}
          spendingReview={spendingReview}
          categories={spendingReview ? [{ categoryKey: 5, name: "Dining", icon: "coffee", isSystemCategory: false, bgColor: "#111111", textColor: "#ffffff" }] : []}
          withFilters={false}
          withPagination={false}
          withSelectRow
          withMultiSelectRow
          readOnlyAccountKeys={readOnlyAccountKeys}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** The desktop table's row for a description (the phone list renders the same rows too). */
const tableRow = (description: string): HTMLElement => {
  const tr = screen
    .getAllByText(description)
    .map((node) => node.closest("tr"))
    .find((node) => node !== null);
  assert.ok(tr, `no table row for ${description}`);
  return tr;
};

test("a completed merchant edit cannot replace the merchant on a different inspected transaction", async () => {
  const first = {
    transactionMerchantKey: 51,
    name: "First merchant",
    logoUrl: null,
    resolvedLogoUrl: null,
    website: "https://first.example",
  };
  const second = { ...first, transactionMerchantKey: 52, name: "Second merchant", website: "https://second.example" };
  const saved = { ...first, website: "https://saved.example" };
  let finish: (value: { transactionMerchant: typeof first }) => void = () => {};
  editMerchant.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  renderTable(undefined, [
    { ...row(1, 3, "Groceries"), transactionMerchantKey: first },
    { ...row(2, 4, "Rent"), transactionMerchantKey: second },
  ]);
  fireEvent.click(tableRow("Groceries"));
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit merchant details" }));
  const website = screen.getByLabelText("Website");
  await user.clear(website);
  await user.type(website, saved.website);
  await user.click(screen.getByRole("button", { name: "Save" }));
  assert.equal(editMerchant.mock.calls.length, 1);
  fireEvent.click(tableRow("Rent"));
  assert.ok(screen.getByText(second.website));
  await act(async () => finish({ transactionMerchant: saved }));
  assert.ok(screen.getByText(second.website));
  assert.equal(screen.queryByText(saved.website), null);
});

test("a transfer without a description is named in the table, on the phone and in its details, without saying it twice", async () => {
  const added = { ...row(1, 3, ""), transactionTypeKey: { name: "TRANSFER_IN" } };
  const sent = {
    ...row(2, 4, ""),
    transactionTypeKey: { name: "TRANSFER_OUT" },
    transferDestination: { type: "account" as const, key: 3, name: "Savings pot" },
  };
  renderTable(undefined, [added, sent, { ...sent, ...row(3, 4, "July savings") }]);

  // The phone list and the table render the same rows.
  assert.equal(screen.getAllByText("Incoming transfer").length, 2);
  assert.equal(screen.queryByText("Transfer"), null);
  assert.equal(within(tableRow("Incoming transfer")).queryByText("Transfer"), null);
  assert.equal(within(tableRow("Transfer to Savings pot")).getAllByText("Transfer to Savings pot").length, 1);
  assert.ok(within(tableRow("July savings")).getByText("Transfer to Savings pot"));
  fireEvent.click(tableRow("Incoming transfer"));
  assert.ok(within(screen.getByRole("dialog")).getByText("Incoming transfer"));
});

describe("rows of an account shared to view only", () => {
  test("every row keeps its actions when the person may change every account", () => {
    renderTable();

    for (const description of ["Groceries", "Rent"]) {
      const tr = tableRow(description);
      assert.ok(within(tr).getByRole("button", { name: "Open menu" }));
      assert.equal(
        within(tr).getByRole("checkbox").hasAttribute("disabled"),
        false,
      );
    }
  });

  test("a view-only row has no menu, no category picker and cannot be selected", () => {
    renderTable(new Set([4]));

    const editable = tableRow("Groceries");
    assert.ok(within(editable).getByRole("button", { name: "Open menu" }));

    const viewOnly = tableRow("Rent");
    assert.equal(
      within(viewOnly).queryByRole("button", { name: "Open menu" }),
      null,
    );
    assert.equal(within(viewOnly).queryByRole("combobox"), null);
    assert.equal(
      within(viewOnly).getByRole("checkbox").hasAttribute("disabled"),
      true,
    );
  });

  test("the inspector of a view-only row offers no edit", () => {
    renderTable(new Set([4]));
    fireEvent.click(tableRow("Rent"));
    assert.equal(screen.queryByRole("button", { name: "Edit" }), null);
  });

  test("the inspector of an editable row still offers edit", () => {
    renderTable(new Set([4]));
    fireEvent.click(tableRow("Groceries"));
    assert.ok(screen.getByRole("button", { name: "Edit" }));
  });
});

describe("selecting a row", () => {
  /** The bulk actions bar: its count, and whether it is open (closed, it is inert). */
  const bulkBar = () => {
    const count = screen.getByText(/^\d+$/, { selector: "strong" });
    const panel = count.closest("[inert], .fixed");
    assert.ok(panel, "no bulk actions bar");
    return {
      count: Number(count.textContent),
      open: !panel.hasAttribute("inert"),
    };
  };

  test("ticking a row's checkbox selects it and opens the bulk actions, ticking again clears it", () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      renderTable();
      assert.deepEqual(bulkBar(), { count: 0, open: false });

      const checkbox = within(tableRow("Groceries")).getByRole("checkbox", {
        name: "Select this transaction",
      });
      fireEvent.click(checkbox);

      assert.equal(checkbox.getAttribute("aria-checked"), "true");
      assert.equal(
        within(tableRow("Rent"))
          .getByRole("checkbox", { name: "Select this transaction" })
          .getAttribute("aria-checked"),
        "false",
      );
      assert.deepEqual(bulkBar(), { count: 1, open: true });

      fireEvent.click(checkbox);

      assert.equal(checkbox.getAttribute("aria-checked"), "false");
      assert.deepEqual(bulkBar(), { count: 0, open: false });
      assert.deepEqual(errors, []);
    } finally {
      window.removeEventListener("error", onError);
    }
  });
});

/*
 * The account, category and type filters are applied by the server over the whole range, so a
 * choice whose rows are all on a page not loaded yet must still be offered.
 */
describe("filter choices", () => {
  test("offer every category, account and type, not only those on the loaded rows", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, enabled: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider
          locale="en"
          messages={{ ...commonMessages, ...transactionsMessages }}
        >
          <AccountTransactionsTable
            transactions={[row(1, 3, "Groceries")]}
            categories={[
              {
                categoryKey: 41,
                name: "Books",
                isSystemCategory: false,
                childCategory: [],
              } as never,
            ]}
            accountChoices={[
              { accountKey: 3, accountName: "Account 3" },
              { accountKey: 9, accountName: "Savings" },
            ]}
            transactionTypeChoices={["CARD_PAYMENT", "DEPOSIT"]}
            withPagination={false}
            onServerFiltersChange={() => {}}
          />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();

    await user.click(screen.getAllByRole("button", { name: "Filters" })[0]!);
    await user.click(await screen.findByText("Select category"));
    assert.ok(await screen.findByText("Books"));
    assert.ok(screen.getByText("Uncategorized"));
    await user.keyboard("{Escape}");
    await user.click(screen.getByText("Select account"));
    assert.ok(await screen.findByText("Savings"));
  });
});

test("the spending review confirms the category before saving and never offers to change a read-only row", async () => {
  const user = userEvent.setup();
  patch.mockResolvedValue({ data: {} });
  renderTable(new Set([4]), undefined, true);
  assert.equal(screen.queryByRole("combobox", { name: /category for Rent/ }), null);
  const choose = async () => {
    await user.click(within(tableRow("Groceries")).getByRole("combobox", { name: /category for Groceries/ }));
    await user.click(await screen.findByRole("option", { name: "Dining" }));
    return within(await screen.findByRole("alertdialog"));
  };
  const draft = await choose();
  draft.getByText(/Assign Dining to Groceries/);
  await user.click(draft.getByRole("button", { name: "Cancel" }));
  assert.equal(patch.mock.calls.length, 0);
  const confirmed = await choose();
  await user.click(confirmed.getByRole("button", { name: "Save" }));
  assert.deepEqual(patch.mock.calls, [["/v1/account/transaction/1", { categoryKey: "5" }]]);
  assert.deepEqual(track.mock.calls.at(-1), ["in_app_nudge_interacted", { nudge: "first_spending", action: "completed" }]);
});
