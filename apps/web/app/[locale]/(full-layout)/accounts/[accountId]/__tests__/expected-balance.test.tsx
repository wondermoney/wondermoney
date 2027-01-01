// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, test, vi } from "vitest";

import { normalizeAccountResponse } from "@/lib/api/account/useAccount";
import { normalizeAccountsResponse } from "@/lib/api/account/useAccounts";
import type { Transaction } from "@/lib/api/account/useTransactions";
import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import commonMessages from "../../../../../../messages/en/common.json";
import privacyMessages from "../../../../../../messages/en/navigation.json";
import transactionsMessages from "../../../../../../messages/en/transactions.json";
import AccountClient from "../account-client";

/*
 * What a person typed that the bank has not sent yet, on the account's page: the expected balance under
 * the bank's, what it opens to, and an entry's state, note and answer. Only the HTTP client is faked: it
 * answers as the API does after each change.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/api", () => ({
  default: api,
  getApiUrl: () => "http://api.test",
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/accounts/7",
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountTransactionAddModal", () => ({
  default: () => null,
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => true,
}));

const copy = transactionsMessages.bankWait;

type State = NonNullable<Transaction["bankWait"]>;
interface Row {
  key: number;
  name: string;
  amount: number;
  day: number;
  state?: State | null;
  answerable?: boolean;
  hidden?: boolean;
}

/** The account as the API holds it; an answer changes it. */
let server: {
  balance: number;
  rows: Row[];
  /** False for an API from before the expected balance. */
  knowsBankWait: boolean;
  ownerRate: number | null;
  creditCard: boolean;
  myAccess: "owner" | "read";
};

const date = (day: number) =>
  `2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`;

const accountBody = () => {
  const waiting = server.rows.filter(
    (row) => row.state === "waiting" && !row.hidden,
  );
  const sum = waiting.reduce((total, row) => total + row.amount, 0);
  const ownerCode = server.ownerRate === null ? "EUR" : "USD";
  const owned = (value: number) => value * (server.ownerRate ?? 1);
  return {
    accountKey: 7,
    accountName: "Current account",
    accountOwnerAppuserKey: { currencyKey: { code: ownerCode } },
    appuserCurrencyBalance: owned(server.balance),
    balance: server.balance,
    creditCard: server.creditCard
      ? {
          statementCloseDay: 5,
          paymentDueDay: 20,
          creditLimit: null,
          minimumPaymentPercent: null,
        }
      : null,
    currencyKey: { code: "EUR" },
    fxStatus: "exact",
    isOwnedByViewer: true,
    myAccess: server.myAccess,
    refreshedAt: "2026-12-29T08:00:00.000Z",
    source: "open_banking",
    ...(server.knowsBankWait
      ? {
          expectedBalance:
            waiting.length === 0
              ? null
              : {
                  appuserCurrencyBalance: owned(server.balance + sum),
                  balance: server.balance + sum,
                  entries: waiting.map((row) => ({
                    amount: row.amount,
                    description: row.name,
                    merchantName: null,
                    transactionDate: date(row.day),
                    transactionKey: row.key,
                  })),
                },
        }
      : {}),
  };
};

const transactionsBody = () =>
  server.rows.map((row) => ({
    transactionKey: row.key,
    transactionDate: date(row.day),
    accountKey: {
      accountKey: 7,
      accountName: "Current account",
      currencyKey: { code: "EUR" },
    },
    settlementAmount: row.amount,
    settlementCurrencyKey: { code: "EUR" },
    appuserSettlementAmount: row.amount,
    appuserCurrencyKey: { code: "EUR" },
    balance: null,
    appuserCurrencyBalance: row.state && row.state !== "in_balance" ? null : 55,
    appuserTransactionCategories: [],
    description: row.name,
    descriptionDirty: row.name,
    reviewed: true,
    hidden: row.hidden ?? false,
    fxStatus: "exact",
    ...(server.knowsBankWait
      ? {
          bankMatchable: Boolean(row.state),
          bankWait: row.state ?? null,
          bankWaitAnswerable: Boolean(row.state) && (row.answerable ?? true),
        }
      : {}),
  }));

const answers: Record<string, () => unknown> = {
  "/v1/account/7": () => ({ account: accountBody() }),
  "/v1/account": () => ({ accounts: [accountBody()] }),
  "/v1/account/7/transaction": () => ({ transactions: transactionsBody() }),
};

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
  // A date shows its year only when that is not the running one.
  vi.useFakeTimers({ now: new Date("2026-12-31T10:00:00Z"), toFake: ["Date"] });
  server = {
    balance: 1000,
    rows: [
      { key: 31, name: "Lunch", amount: -20, day: 28, state: "waiting" },
      { key: 32, name: "Refund", amount: 5.5, day: 27, state: "waiting" },
      { key: 30, name: "Rent", amount: -500, day: 26 },
    ],
    knowsBankWait: true,
    ownerRate: null,
    creditCard: false,
    myAccess: "owner",
  };
  api.get.mockImplementation((url: string) =>
    answers[url]
      ? Promise.resolve({ data: answers[url]() })
      : new Promise(() => {}),
  );
  // What the API does with an answer.
  api.put.mockImplementation(
    async (url: string, { included }: { included: boolean }) => {
      const key = Number(/transaction\/(\d+)\/bank-balance/.exec(url)?.[1]);
      const row = server.rows.find((candidate) => candidate.key === key);
      assert.ok(row);
      row.state = included ? "in_balance" : "waiting";
      return { data: undefined };
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

function renderPage({ hidden = false } = {}) {
  setStoredPrivacyMode(hidden);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{
          ...commonMessages,
          ...privacyMessages,
          ...transactionsMessages,
        }}
      >
        <WithPrivacyMode hidden={hidden}>
          <AccountClient
            accountId={7}
            serverRenderedAt={Date.now()}
            initialAccountData={normalizeAccountResponse({
              account: accountBody(),
            })}
            initialAccountsData={normalizeAccountsResponse({
              accounts: [accountBody()],
            })}
            initialTransactionsData={{
              transactions: transactionsBody() as unknown as Transaction[],
            }}
            initialConfigsData={{ categories: [], currencies: [] } as never}
            initialAccountMetricsData={{ metrics: [] } as never}
            initialForecastData={{ accounts: [] } as never}
          />
        </WithPrivacyMode>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const line = () =>
  screen.queryByRole("button", { name: /^Expected balance/ });
const openList = async () => {
  await userEvent.click(line()!);
  return screen.findByRole("dialog", { name: copy["expected-balance"] });
};
const texts = (element: HTMLElement) =>
  (element.textContent ?? "").replace(/\s+/g, " ").trim();
/** The desktop table's row (the phone list renders the same rows too). */
const tableRow = (name: string) => {
  const row = screen
    .getAllByText(name)
    .map((node) => node.closest("tr"))
    .find((node) => node !== null);
  assert.ok(row, `no row for ${name}`);
  return row;
};
const openDetails = async (name: string) => {
  await userEvent.click(tableRow(name));
  return screen.findByRole("dialog");
};
const only = (row: Partial<Row>) => {
  server.rows = [
    { key: 31, name: "Lunch", amount: -20, day: 28, ...row },
    server.rows[2],
  ];
};

describe("the expected balance", () => {
  test("is a second figure under the bank's, and opens to the bank's balance, each entry and the total", async () => {
    renderPage();
    assert.match(texts(line()!), /^Expected balance €985\.50$/);

    const list = await openList();
    assert.match(texts(list), /^The bank’s balance plus what you added/);
    assert.match(texts(list), /Bank’s balance €1,000\.00/);
    const entries = within(list).getAllByRole("listitem");
    assert.deepEqual(entries.map(texts), [
      "Lunch Dec 28 −€20.00",
      "Refund Dec 27 +€5.50",
    ]);
    assert.match(texts(list), /Expected balance €985\.50$/);
  });

  test.each([
    ["nothing waits", () => only({ state: "in_balance" })],
    ["the API is older", () => (server.knowsBankWait = false)],
  ])("is not there when %s", (_case, change) => {
    change();
    renderPage();
    screen.getByText("Account balance");
    assert.equal(line(), null);
    assert.equal(screen.queryByText(copy.waiting), null);
  });

  test("follows a card's balance sign", () => {
    server.creditCard = true;
    server.balance = -300;
    only({ state: "waiting" });
    renderPage();
    assert.match(texts(line()!), /−€320\.00$/);
  });

  test("shows in the owner's currency like the balance, with the account's beside it", () => {
    server.ownerRate = 2;
    renderPage();
    assert.match(texts(line()!), /\$1,971\.00 €985\.50$/);
  });

  test("privacy mode hides it and every amount in its list", async () => {
    renderPage({ hidden: true });
    assert.match(texts(line()!), /Hidden amount/);
    const list = await openList();
    assert.equal(within(list).getAllByText("Hidden amount").length, 4);
    assert.doesNotMatch(
      `${texts(line()!)}${texts(list)}`.replace(/Dec \d+/g, ""),
      /\d/,
    );
  });

  test("an entry leads to its transaction, by keyboard too, even below the rows listed", async () => {
    const booked = Array.from({ length: 6 }, (_, index) => ({
      key: 50 + index,
      name: `Booked ${index}`,
      amount: -1,
      day: 29,
    }));
    server.rows = [...booked, ...server.rows];
    renderPage();
    assert.equal(screen.queryByText("Lunch"), null);

    line()!.focus();
    await userEvent.keyboard("{Enter}");
    const list = await screen.findByRole("dialog", {
      name: copy["expected-balance"],
    });
    within(list).getByRole("button", { name: /^Lunch/ }).focus();
    await userEvent.keyboard("{Enter}");

    await screen.findByText(copy["note-waiting"]);
    assert.equal(
      screen.queryByRole("dialog", { name: copy["expected-balance"] }),
      null,
    );

    await userEvent.keyboard("{Escape}");
    await waitFor(() => assert.equal(document.activeElement, line()));
  });
});

describe("an entry's row", () => {
  test.each([
    ["waiting", copy.waiting],
    ["not_sent", copy["not-sent"]],
    ["upcoming", null],
    ["in_balance", null],
    [null, null],
  ] as [State | null, string | null][])(
    "%s is marked: %s",
    async (state, mark) => {
      only({ state });
      renderPage();
      const row = tableRow("Lunch");
      const marks = [
        copy.waiting,
        copy["not-sent"],
        copy["in-balance"],
      ].filter((text) => within(row).queryByText(text));
      assert.deepEqual(marks, mark ? [mark] : []);
      if (!mark) return;
      // The mark is on the phone's row too, opens what it means and gets the focus back.
      const badges = screen.getAllByRole("button", { name: mark });
      assert.equal(badges.length, 2);
      for (const badge of badges) {
        await userEvent.click(badge);
        within(await screen.findByRole("dialog")).getByRole("status");
        await userEvent.keyboard("{Escape}");
        await waitFor(() => assert.equal(document.activeElement, badge));
      }
    },
  );
});

describe("an entry's details", () => {
  const notSent = `${copy["note-not-sent"]} ${copy["note-not-sent-answer"]}`;
  test.each([
    ["waiting", copy.waiting + copy["note-waiting"], copy["in-balance"]],
    ["not_sent", copy["not-sent"] + notSent, copy["in-balance"]],
    ["upcoming", copy["note-upcoming"], copy["in-balance"]],
    ["in_balance", copy["in-balance"], copy["not-in-balance"]],
  ] as [State, string, string][])(
    "%s say so, with its answer beside matching",
    async (state, status, action) => {
      only({ state });
      renderPage();
      const details = await openDetails("Lunch");
      assert.equal(within(details).getByRole("status").textContent, status);
      within(details).getByRole("button", { name: action });
      within(details).getByRole("button", {
        name: transactionsMessages.transactionMatch.action,
      });
    },
  );

  test("offer no answer to someone who may not give one", async () => {
    server.myAccess = "read";
    only({ state: "not_sent", answerable: false });
    renderPage();
    const details = await openDetails("Lunch");
    assert.equal(
      within(details).getByRole("status").textContent,
      copy["not-sent"] + copy["note-not-sent"],
    );
    assert.equal(within(details).queryByRole("button", { name: copy["in-balance"] }), null);
  });

  test("say nothing of the bank for any other transaction", async () => {
    renderPage();
    const details = await openDetails("Rent");
    assert.equal(within(details).queryByRole("status"), null);
  });

  test("don't say that a hidden entry is counted", async () => {
    only({ state: "waiting", hidden: true });
    renderPage();
    const details = await openDetails("Lunch");
    assert.equal(within(details).getByRole("status").textContent, copy.waiting);
  });
});

describe("answering", () => {
  test("moves the figure and the row, and can be taken back", async () => {
    only({ state: "waiting" });
    renderPage();
    assert.match(texts(line()!), /€980\.00$/);

    const details = await openDetails("Lunch");
    await userEvent.click(
      within(details).getByRole("button", { name: copy["in-balance"] }),
    );
    const back = await within(details).findByRole("button", {
      name: copy["not-in-balance"],
    });
    assert.equal(
      within(details).getByRole("status").textContent,
      copy["in-balance"],
    );
    // Its running balance is there now.
    assert.match(texts(details), /Balance€55\.00/);
    assert.equal(within(tableRow("Lunch")).queryByText(copy.waiting), null);
    assert.equal(screen.queryByText(copy["expected-balance"]), null);

    await userEvent.click(back);
    await within(details).findByRole("button", { name: copy["in-balance"] });
    screen.getByText(copy["expected-balance"]);
    assert.deepEqual(
      api.put.mock.calls.map(([, body]) => body),
      [{ included: true }, { included: false }],
    );
  });

  test("works from the row's menu, the only way to take it back on a phone", async () => {
    only({ state: "in_balance" });
    renderPage();
    await userEvent.click(
      within(tableRow("Lunch")).getByRole("button", { name: "Open menu" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: copy["not-in-balance"] }),
    );
    await waitFor(() => assert.ok(line()));
    assert.deepEqual(toast.success.mock.calls, [[copy["not-in-balance"]]]);
  });

  test("an entry that changed since is read again, and the person is told", async () => {
    only({ state: "waiting" });
    renderPage();
    const details = await openDetails("Lunch");
    api.put.mockImplementation(async () => {
      server.rows[0].state = null;
      throw {
        isAxiosError: true,
        response: { status: 409, data: { code: "transaction_not_waiting" } },
      };
    });
    await userEvent.click(
      within(details).getByRole("button", { name: copy["in-balance"] }),
    );
    await waitFor(() =>
      assert.deepEqual(toast.error.mock.calls, [[copy.changed]]),
    );
    assert.equal(within(details).queryByRole("status"), null);
    assert.equal(screen.queryByText(copy["expected-balance"]), null);
  });

  test("a failed answer leaves everything as it was, and says so", async () => {
    only({ state: "waiting" });
    renderPage();
    const details = await openDetails("Lunch");
    api.put.mockRejectedValue(new Error("offline"));
    await userEvent.click(
      within(details).getByRole("button", { name: copy["in-balance"] }),
    );
    await waitFor(() =>
      assert.deepEqual(toast.error.mock.calls, [
        [transactionsMessages.transactionMatch.errors.failed],
      ]),
    );
    within(details).getByRole("button", { name: copy["in-balance"] });
    screen.getByText(copy["expected-balance"]);
  });
});
