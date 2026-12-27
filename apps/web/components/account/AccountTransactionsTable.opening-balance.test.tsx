// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import commonMessages from "../../messages/en/common.json";
import transactionsMessages from "../../messages/en/transactions.json";
import ptCommonMessages from "../../messages/pt/common.json";
import ptTransactionsMessages from "../../messages/pt/transactions.json";
import AccountTransactionsTable from "./AccountTransactionsTable";

const state = vi.hoisted(() => ({
  operationStatus: "running",
  patch: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: state.toastError, success: state.toastSuccess },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => true,
}));
// The API: the operation answers the test's state, any other read stays pending.
vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) =>
      url.startsWith("/v1/operations/")
        ? Promise.resolve({
            data: {
              correlationId: "op-1",
              progress: { rowsChanged: 2 },
              status: state.operationStatus,
            },
          })
        : new Promise(() => {}),
    patch: state.patch,
  },
  getApiUrl: () => "http://api.test",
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
beforeEach(() => {
  state.operationStatus = "succeeded";
  state.patch.mockReset().mockResolvedValue({ data: { operationId: "op-1" } });
  state.toastError.mockReset();
  state.toastSuccess.mockReset();
});
afterEach(cleanup);

const groceries = {
  transactionKey: 1,
  transactionDate: "2026-11-02T10:00:00.000Z",
  accountKey: {
    accountKey: 3,
    accountName: "Wallet",
    currencyKey: { code: "EUR" },
  },
  settlementAmount: -12,
  settlementCurrencyKey: { code: "EUR" },
  appuserSettlementAmount: -12,
  appuserCurrencyKey: { code: "EUR" },
  balance: 88,
  appuserCurrencyBalance: 88,
  appuserTransactionCategories: [],
  bankSynced: false,
  description: "Groceries",
  descriptionDirty: "GROCERIES",
  reviewed: true,
  hidden: false,
  fxStatus: "exact",
} as unknown as Transaction;

const opening = (overrides: Partial<Transaction> = {}): Transaction => ({
  ...groceries,
  transactionKey: -3,
  settlementAmount: 100,
  appuserSettlementAmount: 100,
  balance: 100,
  appuserCurrencyBalance: 100,
  description: "Initial balance",
  descriptionDirty: "Initial balance",
  ...overrides,
});

function renderTable(
  row: Transaction,
  {
    locale = "en",
    readOnly = false,
    amountsHidden = false,
  }: {
    locale?: "en" | "pt";
    readOnly?: boolean;
    amountsHidden?: boolean;
  } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  setStoredPrivacyMode(amountsHidden);
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={
          locale === "pt"
            ? { ...ptCommonMessages, ...ptTransactionsMessages }
            : { ...commonMessages, ...transactionsMessages }
        }
      >
        <WithPrivacyMode hidden={amountsHidden}>
          <AccountTransactionsTable
            layout="ledger"
            transactions={[groceries, row]}
            categories={[]}
            withAccountFilter={false}
            withFilters={false}
            withPagination={false}
            withSelectRow
            withMultiSelectRow
            readOnlyAccountKeys={new Set(readOnly ? [3] : [])}
          />
        </WithPrivacyMode>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { invalidate, unmount };
}

/** The desktop table's opening-balance row (the phone list renders it too). */
const openingRow = (name = "Opening balance"): HTMLElement => {
  const tr = screen
    .getAllByText(name)
    .map((node) => node.closest("tr"))
    .find((node) => node !== null);
  if (!tr) throw new Error("no opening balance row");
  return tr;
};
const openInspector = () => {
  fireEvent.click(openingRow());
  return within(screen.getByRole("dialog"));
};

describe("the opening balance under an account's transactions", () => {
  test("is named in the reader's language, not in the API's English", () => {
    renderTable(opening(), { locale: "pt" });
    expect(openingRow("Saldo inicial")).toBeDefined();
    expect(screen.queryByText("Initial balance")).toBeNull();
  });

  test("is not money in, and offers nothing a transaction does", () => {
    renderTable(opening());
    const tr = within(openingRow());
    expect(tr.queryByText(/^\+/)).toBeNull();
    expect(tr.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(tr.queryByRole("combobox")).toBeNull();
    expect(tr.getByRole("checkbox").hasAttribute("disabled")).toBe(true);
  });

  test("on a bank account says where it comes from and cannot be changed", () => {
    renderTable(opening({ bankSynced: true }));
    const drawer = openInspector();
    expect(drawer.getByText(/your bank reports/)).toBeDefined();
    expect(drawer.queryByRole("textbox")).toBeNull();
    expect(drawer.queryByRole("button", { name: "Save" })).toBeNull();
    expect(drawer.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  test.each([
    ["an account the person can only view", opening(), true],
    ["an API that does not say who decides it", opening({ bankSynced: undefined }), false],
  ])("cannot be changed on %s", (_, row, readOnly) => {
    renderTable(row, { readOnly });
    expect(openInspector().queryByRole("textbox")).toBeNull();
  });

  test("on a manual account is saved, and the lists refresh once the balances are rebuilt", async () => {
    const user = userEvent.setup();
    const { invalidate } = renderTable(opening());
    const drawer = openInspector();
    const field = drawer.getByRole("textbox", { name: /Opening balance/ });
    expect((field as HTMLInputElement).value).toBe("100");
    await user.clear(field);
    await user.type(field, "-250.5");
    await user.click(drawer.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(state.patch.mock.calls).toEqual([
        ["/v1/account/3", { openingBalance: -250.5 }],
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ["accounts"] }),
      ),
    );
    expect(state.toastError).not.toHaveBeenCalled();
  });

  test("refreshes the lists even when the person leaves the page before the balances are rebuilt", async () => {
    state.operationStatus = "running";
    const user = userEvent.setup();
    const { invalidate, unmount } = renderTable(opening());
    const drawer = openInspector();
    await user.clear(drawer.getByRole("textbox"));
    await user.type(drawer.getByRole("textbox"), "50");
    await user.click(drawer.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toastSuccess).toHaveBeenCalled());
    unmount();
    expect(invalidate).not.toHaveBeenCalled();

    state.operationStatus = "succeeded";
    await waitFor(
      () =>
        expect(invalidate).toHaveBeenCalledWith(
          expect.objectContaining({ queryKey: ["accounts"] }),
        ),
      { timeout: 4000 },
    );
  });

  test("stays hidden with amounts hidden, until the person chooses to edit it", async () => {
    const user = userEvent.setup();
    renderTable(opening(), { amountsHidden: true });
    const drawer = openInspector();
    expect(drawer.queryByRole("textbox")).toBeNull();
    await user.click(drawer.getByRole("button", { name: "Edit" }));
    expect((drawer.getByRole("textbox") as HTMLInputElement).value).toBe("100");
  });

  test("says so when the balances could not be rebuilt", async () => {
    state.operationStatus = "failed";
    const user = userEvent.setup();
    renderTable(opening());
    const drawer = openInspector();
    await user.clear(drawer.getByRole("textbox"));
    await user.type(drawer.getByRole("textbox"), "0");
    await user.click(drawer.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toastError).toHaveBeenCalled());
  });

  test("keeps what was typed when it is not a number or the save is refused", async () => {
    state.patch.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    renderTable(opening());
    const drawer = openInspector();
    const field = drawer.getByRole("textbox") as HTMLInputElement;
    await user.clear(field);
    await user.type(field, "abc");
    await user.click(drawer.getByRole("button", { name: "Save" }));
    expect(await drawer.findByText("Invalid opening balance")).toBeDefined();
    expect(state.patch).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, "75");
    await user.click(drawer.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.toastError).toHaveBeenCalled());
    expect(field.value).toBe("75");
  });
});
