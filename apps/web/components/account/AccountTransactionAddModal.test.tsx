// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, test, vi } from "vitest";

import type { Account } from "@/lib/api/account/useAccounts";
import { FAR_ZONES, inTimeZone } from "@/lib/utils/time-zone-test-utils";

import messages from "../../messages/en/common.json";
import AccountTransactionAddModal from "./AccountTransactionAddModal";

const mocks = vi.hoisted(() => {
  const euro = { code: "EUR", currencyKey: 151, description: "Euro" };
  const dollar = { code: "USD", currencyKey: 150, description: "US Dollar" };
  const pound = { code: "GBP", currencyKey: 47, description: "Pound" };
  const yen = { code: "JPY", currencyKey: 88, description: "Yen" };
  return {
    accounts: {
      accounts: [
        { accountKey: 9, accountName: "Everyday", currencyKey: euro, source: "manual" },
        { accountKey: 10, accountName: "Savings", currencyKey: pound, source: "manual" },
        { accountKey: 11, accountName: "Bank", currencyKey: euro, source: "open_banking" },
        { accountKey: 12, accountName: "Yen wallet", currencyKey: yen, source: "manual" },
      ],
    },
    api: {
      delete: vi.fn(),
      get: vi.fn(),
      patch: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
    },
    configs: {
      categories: [],
      currencies: [euro, dollar, pound, yen],
      transactionTypes: [{ name: "EXPENSE", transactionTypeKey: 1 }],
    },
    merchants: {
      transactionMerchants: [
        { name: "Diner NYC", transactionMerchantKey: 77 },
        { name: "Book Barn", transactionMerchantKey: 78 },
      ],
    },
    toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
  };
});
vi.mock("@/lib/api/api", () => ({ default: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: mocks.configs, isLoading: false }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: mocks.accounts, isLoading: false }),
}));
vi.mock("@/lib/api/account/useTransactionMerchants", () => ({
  default: () => ({ data: mocks.merchants, isLoading: false }),
}));

const allAccounts = mocks.accounts.accounts as unknown as Account[];
const [everyday, savings] = allAccounts;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((media: string) => ({
    addEventListener() {},
    matches: true,
    media,
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  // `useFeature` reads the server's own features with `fetch`: never ask a server that happens to run here.
  vi.stubGlobal("fetch", async (url: string) => {
    assert.match(url, /\/v1\/instance$/);
    return Response.json({ features: { ai: { ocr: true } } });
  });
  mocks.api.get.mockResolvedValue({ data: {} });
  mocks.api.put.mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  localStorage.clear();
  Object.values(mocks.api).forEach((method) => method.mockReset());
  Object.values(mocks.toast).forEach((method) => method.mockReset());
});

/** A request that answers when the test says so. */
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

/** What the API answers after reading a receipt. */
const receipt = (
  transactionOcrImportId = 5,
  transactionInfo: Record<string, unknown> = {},
) => ({
  data: {
    transactionInfo: {
      settlementAmount: 50,
      settlementCurrencyId: 150,
      transactionDate: "2026-12-20T12:00:00.000Z",
      transactionMerchantId: 77,
      transactionMerchantName: "Diner NYC",
      ...transactionInfo,
    },
    transactionOcrImportId,
  },
});

/** A page that keeps the modal mounted, as every page that offers it does. */
function Page({ accounts }: { accounts: Account[] }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open again
      </button>
      <AccountTransactionAddModal
        accounts={accounts}
        isOpen={open}
        setOpen={setOpen}
        trigger={null}
      />
    </>
  );
}

function renderPage(accounts: Account[] = [everyday]) {
  const client = new QueryClient();
  const page = (shown: Account[]) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={messages}
        // Tags have their own message file, unused here.
        onError={() => {}}
        timeZone="UTC"
      >
        <Page accounts={shown} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(page(accounts));
  return {
    showAccounts: (next: Account[]) => view.rerender(page(next)),
    user: userEvent.setup(),
  };
}

const button = (name: string) => screen.getByRole("button", { name });

async function sendReceipt(user: UserEvent) {
  await user.click(
    await screen.findByRole("button", {
      name: messages["autofill-transaction"],
    }),
  );
  await user.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File(["x"], "receipt.png", { type: "image/png" }),
  );
  await user.click(screen.getAllByRole("checkbox")[0]);
  await user.click(button(messages["extract-data"]));
}

const amountField = () =>
  document.querySelector<HTMLInputElement>('input[name="settlementAmount"]');

async function scan(user: UserEvent) {
  await sendReceipt(user);
  await waitFor(() => assert.equal(amountField()?.value, "50"));
}

/** The picker whose button shows exactly `text`. */
const picker = (text: string) => {
  const found = screen
    .getAllByRole("combobox")
    .find((combobox) => combobox.textContent === text);
  assert.ok(found, `no picker shows ${text}`);
  return found;
};

async function pick(user: UserEvent, shown: string, option: RegExp) {
  await user.click(picker(shown));
  await user.click(await screen.findByRole("option", { name: option }));
}

const pickType = (user: UserEvent) =>
  pick(user, messages["transaction-type-placeholder"], /./);

const calls = (path: string) =>
  mocks.api.put.mock.calls.filter(([url]) => String(url).endsWith(path));

async function submitReceipt(user: UserEvent) {
  await user.click(button(messages.submit));
  await waitFor(() => assert.equal(calls("/confirm").length, 1));
  return calls("/confirm")[0][1] as Record<string, unknown>;
}

async function assertEmptyForm() {
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("button", {
    name: messages["autofill-transaction"],
  });
  assert.equal(amountField()?.value, "");
  assert.doesNotMatch(dialog.textContent ?? "", /Diner NYC|Book Barn/);
}

test("manual entry starts with the amount, defaults to a card payment and excludes view-only accounts", async () => {
  const card = { name: "CARD_PAYMENT", transactionTypeKey: 20 };
  mocks.configs.transactionTypes.push(card);
  const readonly = {
    ...mocks.accounts.accounts[0],
    accountKey: 91,
    accountName: "View only savings",
    myAccess: "read",
  };
  mocks.accounts.accounts.push(readonly);
  try {
    const { user } = renderPage();
    await screen.findByText("Card payment");
    const amount = amountField()!;
    const account = picker("Everyday");
    assert.ok(
      amount.compareDocumentPosition(account) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await user.click(account);
    await screen.findByRole("option", { name: /Savings/ });
    assert.equal(screen.queryByText("View only savings"), null);
  } finally {
    mocks.configs.transactionTypes.pop();
    mocks.accounts.accounts.pop();
  }
});

test("saves a receipt in the currency it was read in, with the notes typed", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);

  picker("USD");
  await pickType(user);
  await user.click(button(messages["other-details"]));
  await user.type(
    screen.getByPlaceholderText(messages["transaction-notes-placeholder"]),
    "client dinner",
  );

  const body = await submitReceipt(user);
  assert.equal(body.settlementCurrencyId, "150");
  assert.equal(body.settlementAmount, "50");
  assert.equal(body.accountId, "9");
  assert.equal(body.notes, "client dinner");
});

/** The server found no rate from the currency typed to the account's. */
const noRate = Object.assign(new Error("422"), {
  response: {
    data: {
      code: "account_amount_required",
      details: { accountCurrency: "EUR", transactionCurrency: "USD" },
      message: "No exchange rate",
    },
    status: 422,
  },
});
const chargedField = () =>
  document.querySelector<HTMLInputElement>('input[name="chargedAmount"]');

test("asks what the account was charged when no rate gives it, and sends that with the receipt's own amount", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  assert.equal(chargedField(), null);

  mocks.api.put.mockRejectedValueOnce(noRate);
  await user.click(button(messages.submit));

  await screen.findByText("Amount charged in EUR");
  assert.equal(amountField()?.value, "50");
  assert.equal(mocks.toast.error.mock.calls.length, 0);

  // Left blank, nothing is sent again.
  await user.click(button(messages.submit));
  await screen.findByText(messages["invalid-amount"]);
  assert.equal(calls("/confirm").length, 1);

  await user.type(chargedField()!, "45.10");
  await user.click(button(messages.submit));
  await waitFor(() => assert.equal(calls("/confirm").length, 2));
  const body = calls("/confirm")[1][1] as Record<string, unknown>;
  assert.equal(body.settlementAmount, "45.1");
  assert.equal(body.settlementCurrencyId, "151");
  assert.equal(body.originalAmount, "50");
  assert.equal(body.originalCurrencyId, "150");
  assert.ok(!("chargedAmount" in body));
});

test("a sum typed before the currency was picked is saved in that currency's decimals", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  await user.clear(amountField()!);
  await user.type(amountField()!, "100/3");
  screen.getByText("= 33.33");

  await pick(user, "USD", /^JPY/);
  await waitFor(() => assert.equal(amountField()?.value, "33"));

  const body = await submitReceipt(user);
  assert.equal(body.settlementAmount, "33");
  assert.equal(body.settlementCurrencyId, "88");
});

const originalField = () =>
  document.querySelector<HTMLInputElement>('input[name="originalAmount"]');

test.each([
  ["the details are folded", /^USD/, "33.33", /^JPY/, "33"],
  ["the details are folded", /^JPY/, "33", /^USD/, "33.33"],
  ["the switch is turned off", /^USD/, "33.33", /^JPY/, "33"],
  ["the switch is turned off", /^JPY/, "33", /^USD/, "33.33"],
])(
  "an original amount typed as a sum follows its currency after %s and back (%s)",
  async (hidden, from, before, to, after) => {
    const { user } = renderPage([everyday]);
    const details = messages["other-details"];
    const toggle = () =>
      hidden === "the details are folded"
        ? user.click(button(details))
        : user.click(screen.getByRole("switch"));
    await user.click(await screen.findByRole("button", { name: details }));
    await user.click(screen.getByRole("switch"));
    await pick(user, messages.currency, from);
    await user.type(originalField()!, "100/3");
    await user.tab();
    assert.equal(originalField()?.value, before);

    await toggle();
    await waitFor(() => assert.equal(originalField(), null));
    await toggle();
    await waitFor(() => assert.equal(originalField()?.value, before));

    await pick(user, from.source.slice(1), to);
    await waitFor(() => assert.equal(originalField()?.value, after));
  },
);

test("a charge typed as a sum follows the account when another one is asked about", async () => {
  const { user } = renderPage(allAccounts);
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  await pick(user, messages["transaction-account-placeholder"], /Everyday/);
  mocks.api.put.mockRejectedValueOnce(noRate);
  await user.click(button(messages.submit));
  await screen.findByText("Amount charged in EUR");
  await user.type(chargedField()!, "100/3");
  await user.tab();
  assert.equal(chargedField()?.value, "33.33");

  await pick(user, "Everyday", /Yen wallet/);
  assert.equal(chargedField(), null);
  mocks.api.put.mockRejectedValueOnce(
    Object.assign(new Error("422"), {
      response: {
        data: {
          ...noRate.response.data,
          details: { accountCurrency: "JPY", transactionCurrency: "USD" },
        },
        status: 422,
      },
    }),
  );
  await user.click(button(messages.submit));
  await screen.findByText("Amount charged in JPY");
  await waitFor(() => assert.equal(chargedField()?.value, "33"));
});

test("stops asking for the amount charged once the amount is in the account's currency", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  mocks.api.put.mockRejectedValueOnce(noRate);
  await user.click(button(messages.submit));
  await screen.findByText("Amount charged in EUR");
  await user.type(chargedField()!, "45.10");

  await pick(user, "USD", /^EUR/);

  assert.equal(chargedField(), null);
  await user.click(button(messages.submit));
  await waitFor(() => assert.equal(calls("/confirm").length, 2));
  const body = calls("/confirm")[1][1] as Record<string, unknown>;
  assert.equal(body.settlementAmount, "50");
  assert.equal(body.settlementCurrencyId, "151");
  assert.equal(body.originalAmount, undefined);
});

test("keeps the receipt's currency when the person then picks the account", async () => {
  const { user } = renderPage(allAccounts);
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);

  await pick(user, messages["transaction-account-placeholder"], /Savings/);

  picker("USD");
  await pickType(user);
  assert.equal((await submitReceipt(user)).settlementCurrencyId, "150");
});

test("uses the account's currency when the receipt's could not be read", async () => {
  const { user } = renderPage([savings]);
  mocks.api.post.mockResolvedValue(
    receipt(5, { settlementCurrencyId: undefined }),
  );
  await scan(user);

  picker("GBP");
  screen.getByText(messages["receipt-currency-unread"]);
  await pickType(user);
  assert.equal((await submitReceipt(user)).settlementCurrencyId, "47");
});

test("asks to check the currency only until the person picks one", async () => {
  const { user } = renderPage([savings]);
  mocks.api.post.mockResolvedValue(
    receipt(5, { settlementCurrencyId: undefined }),
  );
  await scan(user);

  await pick(user, "GBP", /^USD/);

  assert.ok(!screen.queryByText(messages["receipt-currency-unread"]));
});

test.each(["picked", "default"])(
  "losing edit access to the %s account requires a new choice and keeps the amount and currency",
  async (source) => {
    const initial = source === "picked" ? [everyday, savings] : [savings];
    const { user, showAccounts } = renderPage(initial);
    if (source === "picked")
      await pick(user, messages["transaction-account-placeholder"], /Savings/);
    picker("GBP");
    await user.type(amountField()!, "27.50");
    await pickType(user);
    await pick(user, messages["transaction-merchant-placeholder"], /Diner NYC/);

    // Everyday is the only account left to write to, but this was a Savings expense.
    const original = mocks.accounts;
    const refreshed = original.accounts.map((account) => ({
      ...account,
      myAccess: account.accountKey === everyday.accountKey ? "write" : "read",
    }));
    try {
      mocks.accounts = { accounts: refreshed };
      showAccounts(
        initial.map((account) => ({
          ...account,
          myAccess: account.accountKey === everyday.accountKey ? "write" : "read",
        })),
      );
      picker(messages["transaction-account-placeholder"]);
      picker("GBP");
      assert.equal(amountField()?.value, "27.50");
      await user.click(button(messages["add-transaction"]));
      await screen.findByText(messages["invalid-account"]);
      assert.equal(mocks.api.post.mock.calls.length, 0);

      await pick(user, messages["transaction-account-placeholder"], /Everyday/);
      picker("Everyday");
      picker("GBP");
      assert.equal(amountField()?.value, "27.50");
      mocks.api.post.mockResolvedValue({ data: {} });
      await user.click(button(messages["add-transaction"]));
      await waitFor(() => assert.equal(mocks.api.post.mock.calls.length, 1));
      const [path, body] = mocks.api.post.mock.calls[0];
      assert.equal(path, "/v1/account/9/transaction");
      assert.equal(body.settlementAmount, "27.5");
      assert.equal(body.settlementCurrencyId, "47");
    } finally {
      mocks.accounts = original;
    }
  },
);

test("a typed transaction takes the currency of the account picked, until the person picks one", async () => {
  const { user } = renderPage(allAccounts);

  await pick(user, messages["transaction-account-placeholder"], /Savings/);
  await pick(user, "GBP", /^USD/);
  await pick(user, "Savings", /Everyday/);

  picker("USD");
});

test("opens empty after a receipt is saved, and closes without an error", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  await submitReceipt(user);
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));

  await user.click(button("open again"));
  await assertEmptyForm();
  mocks.api.put.mockRejectedValue(new Error("409"));
  await user.keyboard("{Escape}");

  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.equal(calls("/reject").length, 0);
  assert.equal(mocks.toast.error.mock.calls.length, 0);
});

test("opens empty after a receipt is closed without saving, and discards it", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);

  await user.keyboard("{Escape}");
  await user.click(button("open again"));

  await assertEmptyForm();
  assert.deepEqual(
    calls("/reject").map(([url]) => url),
    ["/v1/account/transaction/ocr/5/reject"],
  );
});

test("a receipt read after its form was closed is discarded, not put in the next receipt's form", async () => {
  const { user } = renderPage();
  const first = deferred();
  mocks.api.post.mockReturnValueOnce(first.promise);
  await sendReceipt(user);
  await screen.findByText(messages["ocr-process-ongoing"]);
  await user.keyboard("{Escape}");

  await user.click(button("open again"));
  await assertEmptyForm();
  mocks.api.post.mockResolvedValueOnce(
    receipt(6, { transactionMerchantId: 78, transactionMerchantName: "Book Barn" }),
  );
  await scan(user);
  first.resolve(receipt(5, { settlementAmount: 99 }));

  await waitFor(() =>
    assert.deepEqual(
      calls("/reject").map(([url]) => url),
      ["/v1/account/transaction/ocr/5/reject"],
    ),
  );
  assert.equal(amountField()?.value, "50");
  picker("Book Barn");
  await pickType(user);
  await submitReceipt(user);
  assert.equal(
    calls("/confirm")[0][0],
    "/v1/account/transaction/ocr/6/confirm",
  );
});

test("a receipt still being read stays out of the form of another account", async () => {
  const { showAccounts, user } = renderPage([everyday]);
  const reading = deferred();
  mocks.api.post.mockReturnValueOnce(reading.promise);
  await sendReceipt(user);

  showAccounts([savings]);
  await assertEmptyForm();
  reading.resolve(receipt());

  await waitFor(() => assert.equal(calls("/reject").length, 1));
  await assertEmptyForm();
  picker("Savings");
});

test("a receipt filled in for one account does not show in another's form", async () => {
  const { showAccounts, user } = renderPage([everyday]);
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);

  showAccounts([savings]);

  await assertEmptyForm();
});

test("a receipt that fails to save stays open with what was typed, and can be saved again", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  await user.type(
    screen.getByPlaceholderText(
      messages["transaction-description-placeholder"],
    ),
    "Lunch",
  );
  const saving = deferred();
  mocks.api.put.mockReturnValueOnce(saving.promise);
  await submitReceipt(user);

  // Closing now would lose the entry if the save then failed.
  await user.keyboard("{Escape}");
  assert.equal(calls("/reject").length, 0);
  saving.reject(new Error("500"));

  await waitFor(() =>
    assert.deepEqual(
      mocks.toast.error.mock.calls.map(([message]) => message),
      [messages["toast-add-transaction-error"]],
    ),
  );
  screen.getByDisplayValue("Lunch");
  picker("USD");
  await user.click(button(messages.submit));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.equal(calls("/confirm").length, 2);
  assert.equal(calls("/confirm")[1][1].description, "Lunch");
});

test("a typed transaction whose answer is lost stays open, with no error of its own", async () => {
  const { user } = renderPage();
  await pickType(user);
  await pick(user, messages["transaction-merchant-placeholder"], /Diner NYC/);
  await user.type(amountField()!, "12");
  await user.type(
    screen.getByPlaceholderText(
      messages["transaction-description-placeholder"],
    ),
    "Lunch",
  );
  const save = screen.getByRole<HTMLButtonElement>("button", {
    name: messages["add-transaction"],
  });
  mocks.api.post.mockRejectedValueOnce(new Error("Network Error"));
  await user.click(save);
  await waitFor(() => assert.equal(mocks.api.post.mock.calls.length, 1));

  // The notifier says it may be saved. "Could not add" would be a guess.
  await waitFor(() => assert.equal(save.disabled, false));
  assert.equal(mocks.toast.error.mock.calls.length, 0);
  assert.equal(mocks.toast.success.mock.calls.length, 0);
  screen.getByDisplayValue("Lunch");
});

/** The API's answer about a receipt whose transaction is already there. */
const alreadyConfirmed = () =>
  Object.assign(new Error("409"), {
    response: { data: { code: "receipt_already_confirmed" }, status: 409 },
  });

test("a retry of a receipt the server had already saved counts as saved", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  // The first save reached the server but its answer was lost.
  mocks.api.put.mockRejectedValueOnce(new Error("Network Error"));
  await submitReceipt(user);
  await waitFor(() => assert.equal(mocks.toast.error.mock.calls.length, 1));

  mocks.api.put.mockRejectedValueOnce(alreadyConfirmed());
  await user.click(button(messages.submit));

  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.equal(mocks.toast.error.mock.calls.length, 1);
  assert.deepEqual(
    mocks.toast.success.mock.calls.map(([message]) => message),
    [messages["toast-receipt-already-saved"]],
  );
  assert.equal(calls("/reject").length, 0);
});

test("closing a receipt the server had already saved says it is saved", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  mocks.api.put.mockRejectedValueOnce(alreadyConfirmed());

  await user.keyboard("{Escape}");

  await waitFor(() =>
    assert.deepEqual(
      mocks.toast.success.mock.calls.map(([message]) => message),
      [messages["toast-receipt-already-saved"]],
    ),
  );
  assert.equal(mocks.toast.error.mock.calls.length, 0);
});

test("a receipt the server refuses for another conflict is still an error", async () => {
  const { user } = renderPage();
  mocks.api.post.mockResolvedValue(receipt());
  await scan(user);
  await pickType(user);
  mocks.api.put.mockRejectedValueOnce(
    Object.assign(new Error("409"), {
      response: { data: { code: "conflict" }, status: 409 },
    }),
  );
  await submitReceipt(user);

  await waitFor(() => assert.equal(mocks.toast.error.mock.calls.length, 1));
  screen.getByRole("dialog");
});

test("offline, a save fails at once, the form can be closed and nothing is sent later", async () => {
  const { user } = renderPage();
  await pickType(user);
  await pick(
    user,
    messages["transaction-merchant-placeholder"],
    /Diner NYC/,
  );
  await user.type(amountField()!, "12");
  onlineManager.setOnline(false);
  mocks.api.post.mockRejectedValue(new Error("Network Error"));
  await user.click(button(messages["add-transaction"]));

  await waitFor(() => assert.equal(mocks.toast.error.mock.calls.length, 1));
  assert.equal(amountField()?.value, "12");
  await user.keyboard("{Escape}");
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  const sent = mocks.api.post.mock.calls.length;
  onlineManager.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(mocks.api.post.mock.calls.length, sent);
});

test("offline, a receipt is neither read nor saved later", async () => {
  const { user } = renderPage();
  mocks.api.post.mockRejectedValueOnce(new Error("Network Error"));
  onlineManager.setOnline(false);
  await sendReceipt(user);
  await waitFor(() => assert.equal(mocks.toast.error.mock.calls.length, 1));

  onlineManager.setOnline(true);
  mocks.api.post.mockResolvedValue(receipt());
  await user.click(button(messages["extract-data"]));
  await waitFor(() => assert.equal(amountField()?.value, "50"));
  await pickType(user);
  onlineManager.setOnline(false);
  mocks.api.put.mockRejectedValueOnce(new Error("Network Error"));
  await submitReceipt(user);
  await waitFor(() => assert.equal(mocks.toast.error.mock.calls.length, 2));
  onlineManager.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(calls("/confirm").length, 1);
});

describe.each(FAR_ZONES)("in %s", (zone) => {
  inTimeZone(zone);

  test("a receipt is saved on the day it was read as", async () => {
    const { user } = renderPage();
    mocks.api.post.mockResolvedValue(receipt());
    await scan(user);
    await pickType(user);

    const saved = (await submitReceipt(user)).transactionDate as Date;
    assert.deepEqual(
      [saved.getFullYear(), saved.getMonth(), saved.getDate()],
      [2026, 11, 20],
    );
  });
});
