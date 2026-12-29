// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImportFunnel } from "@wondermoney/shared/analytics";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import type { Account } from "@/lib/api/account/useAccounts";
import type {
  TransactionImportSession,
  TransactionImportView,
} from "@/lib/api/transaction-import/useTransactionImport";

import messages from "../../messages/en/common.json";
import TransactionImportReview from "./TransactionImportReview";

vi.mock("@/lib/api/instance/useInstance", () => ({ useSupportEmail: () => null }));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

const mocks = vi.hoisted(() => ({
  cancel: vi.fn(async () => ({})),
  commit: vi.fn(async () => ({})),
  decide: vi.fn(async () => ({})),
  map: vi.fn(async () => ({})),
  mapCategories: vi.fn(async () => ({})),
  categories: { current: [] as unknown[] },
  parse: vi.fn(async () => ({})),
  view: { current: undefined as TransactionImportView | undefined },
  error: { current: false },
  loadError: { current: { response: { status: 503 } } as unknown },
  placeholder: { current: false },
  refetch: vi.fn(),
  queries: [] as unknown[],
}));

vi.mock("@/lib/api/transaction-import/useTransactionImport", () => {
  const mutation = (fn: unknown) => () => ({
    isPending: false,
    mutateAsync: fn,
  });
  return {
    FINISHED_IMPORT_STATUSES: new Set([
      "succeeded",
      "partial",
      "failed",
      "cancelled",
      "expired",
    ]),
    useCancelTransactionImport: mutation(mocks.cancel),
    useCommitTransactionImport: mutation(mocks.commit),
    useDecideTransactionImportRows: mutation(mocks.decide),
    useMapTransactionImportAccounts: mutation(mocks.map),
    useMapTransactionImportCategories: mutation(mocks.mapCategories),
    useParseTransactionImport: mutation(mocks.parse),
    useTransactionImport: (_id: string, query: unknown) => {
      mocks.queries.push(query);
      return {
        data: mocks.view.current,
        error: mocks.error.current ? mocks.loadError.current : null,
        isError: mocks.error.current,
        isPlaceholderData: mocks.placeholder.current,
        refetch: mocks.refetch,
      };
    },
  };
});
vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: { categories: mocks.categories.current } }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  for (const fn of [
    mocks.cancel,
    mocks.commit,
    mocks.decide,
    mocks.map,
    mocks.mapCategories,
    mocks.parse,
    mocks.refetch,
  ])
    fn.mockClear();
  mocks.categories.current = [];
  mocks.error.current = false;
  mocks.placeholder.current = false;
  mocks.queries.length = 0;
});
afterEach(() => cleanup());

function session(
  overrides: Partial<TransactionImportSession> = {},
): TransactionImportSession {
  return {
    accountId: 3,
    accountMapping: {},
    canCommit: true,
    canRetry: false,
    categoryMapping: {},
    committedAt: null,
    correlationId: "op-1",
    counts: {
      duplicate: 1,
      failed: 0,
      imported: 0,
      invalid: 1,
      new: 2,
      possible_duplicate: 0,
      skipped: 0,
    },
    createdAt: "2026-11-09T10:00:00Z",
    decisions: { import: 2, skip: 1 },
    detailsDeletedAt: null,
    errorCode: null,
    expiresAt: "2026-11-16T10:00:00Z",
    fileName: "Extrato de março 2026.csv",
    format: "statement",
    id: "import-1",
    sourceAccounts: [],
    sourceCategories: [],
    status: "ready",
    upload: null,
    warnings: [],
    ...overrides,
  };
}

const rows: TransactionImportView["rows"] = {
  items: [
    {
      decision: "import",
      error: null,
      id: 11,
      matchedTransaction: null,
      normalized: {
        amount: -42.5,
        currency: "EUR",
        date: "2026-09-02T00:00:00.000Z",
        description: "CONTINENTE",
        merchant: "CONTINENTE",
      },
      sourceRow: 4,
      status: "new",
      targetAccountId: 3,
    },
    {
      decision: "skip",
      error: null,
      id: 12,
      matchedTransaction: {
        amount: 1500,
        date: "2026-09-05T00:00:00.000Z",
        description: "SALARIO",
        id: 90,
      },
      normalized: {
        amount: 1500,
        currency: "EUR",
        date: "2026-09-05T00:00:00.000Z",
        description: "SALARIO",
        merchant: "SALARIO",
      },
      sourceRow: 5,
      status: "duplicate",
      targetAccountId: 3,
    },
    {
      decision: null,
      error: "Unreadable date",
      id: 13,
      matchedTransaction: null,
      normalized: null,
      sourceRow: 6,
      status: "invalid",
      targetAccountId: 3,
    },
  ],
  page: 1,
  pageSize: 50,
  total: 3,
};

function renderReview(
  view: TransactionImportView | undefined,
  onFinished = vi.fn(),
  accounts: Account[] = [],
  onSwitch?: (format: "statement" | "pdf") => void,
) {
  mocks.view.current = view;
  const tree = () => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <TransactionImportReview
        accounts={accounts}
        funnel={funnel}
        importId="import-1"
        onSwitch={onSwitch}
        onCancelled={vi.fn()}
        onFinished={onFinished}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(tree());
  poll = (next) => {
    if (next) mocks.view.current = next;
    rerender(tree());
  };
  return onFinished;
}

/** Reads the session again, as polling does. */
let poll: (next?: TransactionImportView) => void = () => {};
/** The import the modal just staged. */
let funnel: ImportFunnel;
const track = vi.fn();
beforeEach(() => {
  track.mockClear();
  funnel = new ImportFunnel({
    format: "statement",
    kind: "transactions",
    send: track,
  });
  funnel.moveTo("read");
});
const failures = () =>
  track.mock.calls
    .filter(([event]) => event === "import_failed")
    .map(([, { reason, step }]) => [step, reason]);
const refused = (status: number, code?: string) => ({
  response: { data: { code, message: "private.csv" }, status },
});

test("a failed review request gives the user a retry", async () => {
  mocks.error.current = true;
  renderReview(undefined);

  assert.ok(screen.getByText(messages["error-loading-data"]));
  assert.equal(screen.queryByText(messages["import-review-reading"]), null);
  await userEvent.click(
    screen.getByRole("button", { name: messages["try-again"] }),
  );
  assert.equal(mocks.refetch.mock.calls.length, 1);
});

test("rows from the previous filter cannot be changed while the next filter loads", () => {
  mocks.placeholder.current = true;
  renderReview({ rows, session: session() });

  assert.ok(screen.getByText(messages["import-review-reading"]));
  assert.equal(screen.queryByRole("checkbox"), null);
  assert.equal(screen.queryByTestId("transaction-import-review"), null);
});

test("lists the rows with their status, and only readable rows can be included or skipped", async () => {
  renderReview({ rows, session: session() });
  const user = userEvent.setup();

  const review = screen.getByTestId("transaction-import-review");
  assert.ok(review.textContent?.includes("CONTINENTE"));
  assert.ok(
    review.textContent?.includes(messages["import-review-status-duplicate"]),
  );
  assert.ok(review.textContent?.includes("Unreadable date"));
  assert.equal(
    screen.getAllByRole("checkbox").length,
    2,
    "no checkbox on the unreadable row",
  );

  await user.click(screen.getByRole("checkbox", { name: "Import row 4" }));
  await waitFor(() => assert.equal(mocks.decide.mock.calls.length, 1));
  assert.deepEqual(mocks.decide.mock.calls[0], [
    { id: "import-1", input: { decision: "skip", rowIds: [11] } },
  ]);
});

test("filters by status and decides every row of it at once", async () => {
  renderReview({ rows, session: session() });
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: "Already in the account (1)" }),
  );
  assert.deepEqual(mocks.queries.at(-1), {
    page: 1,
    pageSize: 50,
    status: "duplicate",
  });
  await user.click(
    screen.getByRole("button", { name: messages["import-review-include-all"] }),
  );
  await waitFor(() => assert.equal(mocks.decide.mock.calls.length, 1));
  assert.deepEqual(mocks.decide.mock.calls[0], [
    { id: "import-1", input: { decision: "import", status: "duplicate" } },
  ]);
});

test("commits the rows decided import", async () => {
  renderReview({ rows, session: session() });
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Import 2 transactions" }),
  );
  await waitFor(() => assert.equal(mocks.commit.mock.calls.length, 1));
});

test("asks for another review when a payment behind a duplicate expires", () => {
  const onFinished = renderReview({
    rows,
    session: session({ errorCode: "duplicate_review_changed" }),
  });

  assert.match(
    screen.getByRole("alert").textContent ?? "",
    /Check the updated rows before confirming the import again/,
  );
  assert.equal(onFinished.mock.calls.length, 0);
});

test("cannot commit until each account in the file has an account", () => {
  renderReview({
    rows,
    session: session({
      canCommit: false,
      sourceAccounts: [{ label: "Card", rowCount: 2 }],
      status: "needs_mapping",
    }),
  });
  assert.ok(
    screen.getByText(messages["import-review-mapping-title"], {
      selector: "p",
    }),
  );
  assert.equal(
    screen
      .getByRole("button", { name: "Import 2 transactions" })
      .hasAttribute("disabled"),
    true,
  );
  assert.equal(
    screen
      .getByRole("button", { name: messages["import-review-mapping-save"] })
      .hasAttribute("disabled"),
    true,
  );
});

test("pre-fills the mapping with the account the file's IBAN matched", () => {
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        sourceAccounts: [
          {
            label: "PT50000201231234567890154",
            rowCount: 2,
            suggestedAccountId: 7,
          },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [{ accountKey: 7, accountName: "Checking" } as Account],
  );

  assert.ok(screen.getByText("Checking"));
  assert.equal(
    screen
      .getByRole("button", { name: messages["import-review-mapping-save"] })
      .hasAttribute("disabled"),
    false,
    "the suggested account completes the mapping",
  );
});

test("pre-fills a suggested account another member shares, named by whose it is, and saves the file's account to it", async () => {
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        sourceAccounts: [
          {
            label: "PT50000201231234567890154",
            rowCount: 2,
            suggestedAccountId: 9,
          },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [
      {
        accountKey: 7,
        accountName: "Checking",
        isOwnedByViewer: true,
      } as Account,
      {
        accountKey: 9,
        accountName: "Joint",
        isOwnedByViewer: false,
        ownerFirstName: "Ana",
      } as Account,
    ],
  );
  const user = userEvent.setup();

  assert.ok(screen.getByText("Joint · Shared by Ana"));
  await user.click(
    screen.getByRole("button", {
      name: messages["import-review-mapping-save"],
    }),
  );
  await waitFor(() => assert.equal(mocks.map.mock.calls.length, 1));
  assert.deepEqual(mocks.map.mock.calls[0], [
    {
      id: "import-1",
      input: { create: [], mapping: { PT50000201231234567890154: 9 } },
    },
  ]);
});

test("pre-fills no suggestion the select does not offer, so nothing goes to an account it hides", () => {
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        sourceAccounts: [
          {
            label: "PT50000201231234567890154",
            rowCount: 2,
            suggestedAccountId: 9,
          },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [{ accountKey: 7, accountName: "Checking" } as Account],
  );

  assert.equal(
    screen
      .getByRole("button", { name: messages["import-review-mapping-save"] })
      .hasAttribute("disabled"),
    true,
  );
});

test("offers no closed account, and pre-fills no suggestion of one", async () => {
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        sourceAccounts: [
          {
            label: "PT50000201231234567890154",
            rowCount: 2,
            suggestedAccountId: 9,
          },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [
      { accountKey: 7, accountName: "Checking", closed: false } as Account,
      { accountKey: 9, accountName: "Old savings", closed: true } as Account,
    ],
  );
  const user = userEvent.setup();

  assert.equal(
    screen
      .getByRole("button", { name: messages["import-review-mapping-save"] })
      .hasAttribute("disabled"),
    true,
  );
  await user.click(
    screen.getByRole("combobox", { name: "PT50000201231234567890154" }),
  );
  const options = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  assert.ok(options.includes("Checking"));
  assert.ok(!options.some((name) => name?.includes("Old savings")));
});

test("offers a new manual account for each account of a YNAB export, and saves the choice", async () => {
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        format: "ynab",
        sourceAccounts: [
          { label: "Checking", rowCount: 4, suggestedAccountId: 7 },
          { label: "Savings", rowCount: 2 },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [{ accountKey: 7, accountName: "Everyday" } as Account],
  );
  const user = userEvent.setup();

  assert.ok(
    screen.getByText(messages["import-review-mapping-title-ynab"], {
      selector: "p",
    }),
  );
  await user.click(screen.getByRole("combobox", { name: "Savings" }));
  await user.click(
    await screen.findByRole("option", {
      name: "New manual account “Savings”",
    }),
  );
  await user.click(
    screen.getByRole("button", {
      name: messages["import-review-mapping-save"],
    }),
  );

  await waitFor(() => assert.equal(mocks.map.mock.calls.length, 1));
  assert.deepEqual(mocks.map.mock.calls[0], [
    {
      id: "import-1",
      input: { create: ["Savings"], mapping: { Checking: 7 } },
    },
  ]);
});

test("pre-fills each YNAB category with the category of the same name, and saves the choices with the commit", async () => {
  mocks.categories.current = [
    {
      categoryKey: 1,
      childCategory: [
        { categoryKey: 2, isSystemCategory: true, name: "RENT_MORTGAGE" },
      ],
      isSystemCategory: true,
      name: "HOUSING",
    },
    { categoryKey: 5, isSystemCategory: false, name: "Groceries" },
    { categoryKey: 6, isSystemCategory: false, name: "Utilities" },
  ];
  renderReview({
    rows,
    session: session({
      format: "ynab",
      sourceCategories: [
        {
          group: "Everyday Expenses",
          label: "Everyday Expenses: Groceries",
          name: "Groceries",
          rowCount: 3,
        },
        // Matched by the server by the stored name; shown in the person's language.
        {
          group: "Bills",
          label: "Bills: Rent Mortgage",
          name: "Rent Mortgage",
          rowCount: 1,
          suggestedCategoryId: 2,
        },
        {
          group: "Bills",
          label: "Bills: Electricity",
          name: "Electricity",
          rowCount: 2,
        },
        {
          group: "Fun",
          label: "Fun: Dining Out",
          name: "Dining Out",
          rowCount: 1,
        },
      ],
    }),
  });
  const user = userEvent.setup();

  assert.ok(
    screen.getByText(messages["import-review-categories-title"], {
      selector: "p",
    }),
  );
  assert.equal(
    screen.getByRole("combobox", { name: "Everyday Expenses: Groceries" })
      .textContent,
    "Groceries",
  );
  assert.equal(
    screen.getByRole("combobox", { name: "Fun: Dining Out" }).textContent,
    messages["import-review-categories-none"],
  );
  await user.click(
    screen.getByRole("combobox", { name: "Bills: Electricity" }),
  );
  await user.click(await screen.findByRole("option", { name: "Utilities" }));
  await user.click(
    screen.getByRole("button", { name: "Import 2 transactions" }),
  );

  await waitFor(() => assert.equal(mocks.commit.mock.calls.length, 1));
  assert.deepEqual(mocks.mapCategories.mock.calls[0], [
    {
      id: "import-1",
      input: {
        "Bills: Electricity": 6,
        "Bills: Rent Mortgage": 2,
        "Everyday Expenses: Groceries": 5,
        "Fun: Dining Out": null,
      },
    },
  ]);
});

test("names Actual Budget in the account and category steps of an Actual export, pre-fills matching categories, and saves its accounts", async () => {
  mocks.categories.current = [
    { categoryKey: 5, isSystemCategory: false, name: "Groceries" },
    { categoryKey: 6, isSystemCategory: false, name: "Utilities" },
  ];
  renderReview(
    {
      rows,
      session: session({
        canCommit: false,
        format: "actual",
        sourceAccounts: [
          { label: "Checking", rowCount: 5, suggestedAccountId: 7 },
          { label: "Savings", rowCount: 2 },
        ],
        sourceCategories: [
          { label: "Groceries", name: "Groceries", rowCount: 2 },
          { label: "Electricity", name: "Electricity", rowCount: 1 },
        ],
        status: "needs_mapping",
      }),
    },
    vi.fn(),
    [{ accountKey: 7, accountName: "Everyday" } as Account],
  );
  const user = userEvent.setup();

  assert.ok(
    screen.getByText(messages["import-review-mapping-title-actual"], {
      selector: "p",
    }),
  );
  assert.ok(
    screen.getByText(messages["import-review-categories-title-actual"], {
      selector: "p",
    }),
  );
  assert.ok(screen.getByText(messages["import-review-categories-hint-actual"]));
  assert.equal(
    screen.queryByText(messages["import-review-categories-hint"]),
    null,
    "no YNAB wording",
  );
  assert.equal(
    screen.getByRole("combobox", { name: "Groceries" }).textContent,
    "Groceries",
  );
  await user.click(screen.getByRole("combobox", { name: "Savings" }));
  await user.click(
    await screen.findByRole("option", {
      name: "New manual account “Savings”",
    }),
  );
  await user.click(
    screen.getByRole("button", {
      name: messages["import-review-mapping-save"],
    }),
  );

  await waitFor(() => assert.equal(mocks.map.mock.calls.length, 1));
  assert.deepEqual(mocks.map.mock.calls[0], [
    {
      id: "import-1",
      input: { create: ["Savings"], mapping: { Checking: 7 } },
    },
  ]);
});

test("keeps a category the person left uncategorised, even when its name matches", () => {
  mocks.categories.current = [
    { categoryKey: 5, isSystemCategory: false, name: "Groceries" },
  ];
  renderReview({
    rows,
    session: session({
      categoryMapping: { "Everyday Expenses: Groceries": null },
      format: "ynab",
      sourceCategories: [
        {
          group: "Everyday Expenses",
          label: "Everyday Expenses: Groceries",
          name: "Groceries",
          rowCount: 3,
          suggestedCategoryId: 5,
        },
      ],
    }),
  });

  assert.equal(
    screen.getByRole("combobox", { name: "Everyday Expenses: Groceries" })
      .textContent,
    messages["import-review-categories-none"],
  );
});

test("asks for the date order of a QIF file whose dates are all ambiguous", async () => {
  renderReview({
    rows,
    session: session({
      format: "qif",
      warnings: [{ code: "date_order_ambiguous", detail: "day-first" }],
    }),
  });
  const user = userEvent.setup();

  assert.ok(
    screen.getByText(messages["import-review-date-order-title"], {
      selector: "p",
    }),
  );
  await user.click(
    screen.getByRole("button", {
      name: messages["import-statement-date-mdy"],
    }),
  );
  await waitFor(() => assert.equal(mocks.parse.mock.calls.length, 1));
  assert.deepEqual(mocks.parse.mock.calls[0], [
    { id: "import-1", input: { dateOrder: "month-first" } },
  ]);
});

test("offers to carry on a commit whose job stopped", async () => {
  renderReview({
    rows,
    session: session({ canRetry: true, status: "importing" }),
  });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: messages.retry }));
  await waitFor(() => assert.equal(mocks.commit.mock.calls.length, 1));
});

test("keeps the import progress total when a row fails during the commit", () => {
  renderReview({
    rows,
    session: session({
      counts: { duplicate: 0, failed: 1, imported: 2, invalid: 0, new: 2, possible_duplicate: 0, skipped: 0 },
      decisions: { import: 2, skip: 0 },
      status: "importing",
    }),
  });
  assert.match(screen.getByRole("status").textContent ?? "", /2 of 5 transactions/);
});

test("reports a finished import once", () => {
  const onFinished = renderReview({
    rows,
    session: session({
      counts: {
        duplicate: 0,
        failed: 0,
        imported: 2,
        invalid: 1,
        new: 0,
        possible_duplicate: 0,
        skipped: 1,
      },
      status: "succeeded",
    }),
  });
  assert.equal(onFinished.mock.calls.length, 1);
  assert.ok(
    screen.getByRole("status").textContent?.includes("2 transactions imported"),
  );
});

test("says an old import's details are no longer kept, and still shows its summary", () => {
  const counts = {
    duplicate: 0,
    failed: 0,
    imported: 2,
    invalid: 0,
    new: 0,
    possible_duplicate: 0,
    skipped: 1,
  };
  renderReview({
    rows: { items: [], page: 1, pageSize: 50, total: 0 },
    session: session({
      committedAt: "2026-11-01T10:00:00Z",
      counts,
      decisions: { import: 0, skip: 0 },
      detailsDeletedAt: "2026-11-09T03:30:00Z",
      status: "succeeded",
    }),
  });
  const status = screen.getByRole("status");
  assert.ok(status.textContent?.includes("2 transactions imported"));
  assert.ok(
    status.textContent?.includes(messages["import-review-details-deleted"]),
  );
});

test("a recent import does not say its details are gone", () => {
  renderReview({ rows, session: session({ status: "succeeded" }) });
  assert.equal(
    screen
      .getByRole("status")
      .textContent?.includes(messages["import-review-details-deleted"]),
    false,
  );
});

test("names the import by the file it was read from, while it is reviewed and once it is done", () => {
  renderReview({ rows, session: session() });
  assert.equal(
    screen.getByTestId("transaction-import-name").textContent,
    "Extrato de março 2026.csv",
  );
  cleanup();

  renderReview({
    rows: { items: [], page: 1, pageSize: 50, total: 0 },
    session: session({
      detailsDeletedAt: "2026-11-09T03:30:00Z",
      fileName: "銀行明細_2026年10月.ofx",
      status: "succeeded",
    }),
  });
  assert.equal(
    screen.getByTestId("transaction-import-name").textContent,
    "銀行明細_2026年10月.ofx",
  );
});

test("names an import started before file names were kept by the day it was started", () => {
  renderReview({
    rows: { items: [], page: 1, pageSize: 50, total: 0 },
    session: session({
      createdAt: "2026-03-14T10:00:00Z",
      detailsDeletedAt: "2026-03-22T03:30:00Z",
      fileName: null,
      status: "succeeded",
    }),
  });
  const name = screen.getByTestId("transaction-import-name").textContent ?? "";
  assert.match(name, /^Import of .*14.*2026/u);
});

test("shows a possible duplicate beside the transaction it likely repeats, and says when several could be it", async () => {
  const possible = (
    id: number,
    matchedTransaction: TransactionImportView["rows"]["items"][number]["matchedTransaction"],
  ): TransactionImportView["rows"]["items"][number] => ({
    decision: "skip",
    error: null,
    id,
    matchReason: matchedTransaction ? "likely" : "ambiguous",
    matchedTransaction,
    normalized: {
      amount: -42.5,
      currency: "EUR",
      date: "2026-09-02T00:00:00.000Z",
      description: "CONTINENTE MATOSINHOS",
      merchant: "CONTINENTE MATOSINHOS",
    },
    sourceRow: id,
    status: "possible_duplicate",
    targetAccountId: 3,
  });
  renderReview({
    rows: {
      items: [
        possible(21, {
          amount: -42.5,
          date: "2026-09-01T00:00:00.000Z",
          description: "Continente",
          id: 90,
        }),
        possible(22, null),
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    },
    session: session({
      counts: { ...session().counts, possible_duplicate: 2 },
    }),
  });
  const user = userEvent.setup();

  const match = screen.getByTestId("transaction-import-match");
  for (const text of [
    messages["import-review-match-file"],
    messages["import-review-match-account"],
    "CONTINENTE MATOSINHOS",
    "Continente",
  ])
    assert.ok(match.textContent?.includes(text), text);
  assert.equal(screen.getAllByTestId("transaction-import-ambiguous").length, 1);

  // Skipped by default; the person can still include it.
  const include = screen.getByRole("checkbox", { name: "Import row 21" });
  assert.equal(include.getAttribute("aria-checked"), "false");
  await user.click(include);
  await waitFor(() => assert.equal(mocks.decide.mock.calls.length, 1));
  assert.deepEqual(mocks.decide.mock.calls[0], [
    { id: "import-1", input: { decision: "import", rowIds: [21] } },
  ]);
});

const pdfSession = (overrides: Partial<TransactionImportSession> = {}) =>
  session({
    counts: {
      duplicate: 0,
      failed: 0,
      imported: 0,
      invalid: 0,
      new: 3,
      possible_duplicate: 0,
      skipped: 0,
    },
    decisions: { import: 3, skip: 0 },
    fileName: "September.pdf",
    format: "pdf",
    ...overrides,
  });

const reconciled = (
  status: "matched" | "mismatch" | "unavailable",
  difference: number | null,
) => ({
  pageCount: 2,
  pagesRead: 2,
  reconciliation: {
    closingBalance: status === "unavailable" ? null : 2429.3,
    currency: "EUR",
    difference,
    openingBalance: status === "unavailable" ? null : 1000,
    rowsTotal: 1454.3,
    status,
  },
});

test("shows each page of a PDF statement as the model reads it, and lets the person stop it", async () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: pdfSession({
      statementExtraction: { pageCount: 4, pagesRead: 1 },
      status: "parsing",
    }),
  });
  assert.ok(screen.getByText("Read 1 of 4 pages…"));
  await userEvent
    .setup()
    .click(
      screen.getByRole("button", { name: messages["import-review-cancel"] }),
    );
  await waitFor(() => assert.equal(mocks.cancel.mock.calls.length, 1));
});

test("a PDF statement whose balances add up commits without asking", async () => {
  renderReview({
    rows,
    session: pdfSession({ statementExtraction: reconciled("matched", 0) }),
  });
  const check = screen.getByTestId("statement-balance-check");
  assert.ok(
    check.textContent?.includes(messages["import-review-reconcile-matched"]),
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Import 3 transactions" }));
  await waitFor(() => assert.equal(mocks.commit.mock.calls.length, 1));
  assert.deepEqual(mocks.commit.mock.calls[0], [
    { id: "import-1", input: { acknowledgeMismatch: false } },
  ]);
});

test("a PDF statement whose balances do not add up shows the difference, and commits only once the person acknowledges it", async () => {
  renderReview({
    rows,
    session: pdfSession({ statementExtraction: reconciled("mismatch", -25) }),
  });
  const user = userEvent.setup();
  const check = screen.getByTestId("statement-balance-check");
  assert.equal(check.getAttribute("role"), "alert");
  assert.ok(
    check.textContent?.includes(messages["import-review-reconcile-mismatch"]),
  );
  assert.match(
    screen.getByTestId("statement-difference").textContent ?? "",
    /25\.00/,
  );

  const commitButton = screen.getByRole("button", {
    name: "Import 3 transactions",
  });
  assert.equal((commitButton as HTMLButtonElement).disabled, true);

  await user.click(
    screen.getByRole("checkbox", {
      name: messages["import-review-reconcile-acknowledge"],
    }),
  );
  assert.equal((commitButton as HTMLButtonElement).disabled, false);
  await user.click(commitButton);
  await waitFor(() => assert.equal(mocks.commit.mock.calls.length, 1));
  assert.deepEqual(mocks.commit.mock.calls[0], [
    { id: "import-1", input: { acknowledgeMismatch: true } },
  ]);
});

test("shows a PDF statement discrepancy smaller than a cent in full", () => {
  renderReview({
    rows,
    session: pdfSession({
      statementExtraction: reconciled("mismatch", -0.001),
    }),
  });
  assert.match(
    screen.getByTestId("statement-difference").textContent ?? "",
    /0\.001/,
  );
});

test("explains why a PDF with multiple currencies could not be reconciled", () => {
  const { reconciliation, ...extraction } = reconciled("unavailable", null);
  renderReview({
    rows,
    session: pdfSession({
      statementExtraction: {
        ...extraction,
        reconciliation: {
          ...reconciliation,
          closingBalance: 90,
          openingBalance: 100,
          rowsTotal: null,
          unavailableReason: "mixed_currencies",
        },
      },
    }),
  });
  assert.match(
    screen.getByTestId("statement-balance-check").textContent ?? "",
    /more than one currency/,
  );
  assert.equal(screen.queryByTestId("statement-difference"), null);
});

test("a PDF statement with no balances to check says so, and commits without asking", () => {
  renderReview({
    rows,
    session: pdfSession({
      statementExtraction: reconciled("unavailable", null),
    }),
  });
  assert.ok(
    screen
      .getByTestId("statement-balance-check")
      .textContent?.includes(messages["import-review-reconcile-unavailable"]),
  );
  assert.equal(
    (
      screen.getByRole("button", {
        name: "Import 3 transactions",
      }) as HTMLButtonElement
    ).disabled,
    false,
  );
});

test("an import refused because the person can no longer write to the account says so, not that the file is unreadable", () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: session({ errorCode: "account_access", status: "failed" }),
  });
  assert.ok(screen.getByText(messages["import-review-access-lost"]));
  assert.equal(screen.queryByText(messages["import-review-read-failed"]), null);
});

test("a commit stopped part way because the person can no longer write to the account says what it imported and why the rest was not", () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: session({
      counts: {
        duplicate: 0,
        failed: 0,
        imported: 2,
        invalid: 0,
        new: 0,
        possible_duplicate: 0,
        skipped: 3,
      },
      errorCode: "account_access",
      status: "partial",
    }),
  });
  assert.ok(screen.getByText("2 transactions imported, 3 skipped."));
  assert.ok(screen.getByText(messages["import-review-access-lost-partway"]));
  assert.equal(screen.queryByText(messages["import-review-access-lost"]), null);
});

test("a PDF statement that could not be read says why", () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: pdfSession({ errorCode: "too_many_pages", status: "failed" }),
  });
  assert.ok(
    screen.getByText(messages["import-review-pdf-failed-too_many_pages"]),
  );
});

test("a busy statement reader asks the person to try again later", () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: session({ errorCode: "rate_limited", format: "statement", status: "failed" }),
  });
  assert.ok(screen.getByText(/try again later/i));
});

test("a register with conflicting number formats asks for a consistent export", () => {
  renderReview({
    rows: { ...rows, items: [], total: 0 },
    session: session({
      errorCode: "mixed_number_formats",
      format: "actual",
      status: "failed",
    }),
  });
  assert.ok(screen.getByText(/Export it with one decimal separator/));
});

test("counts a file as mapped once it is read, and once however often it is polled", async () => {
  renderReview({ rows, session: session({ status: "parsing" }) });
  assert.deepEqual(track.mock.calls, []);
  poll({ rows, session: session({ format: "generic-csv" }) });
  poll({ rows, session: session({ format: "generic-csv" }) });

  assert.deepEqual(track.mock.calls, [
    ["import_mapped", { kind: "transactions", format: "generic-csv" }],
  ]);
});

test.each([
  ["columns_not_found", "columns_not_found"],
  ["too_many_rows", "too_many_rows"],
  ["no_rows", "empty_file"],
  ["a_newer_code", "unknown"],
])(
  "a file that ends with %s is a failed read, never a mapped import",
  (errorCode, reason) => {
    renderReview({ rows, session: session({ status: "parsing" }) });
    poll({ rows, session: session({ errorCode, status: "failed" }) });
    poll({ rows, session: session({ errorCode, status: "failed" }) });

    assert.deepEqual(track.mock.calls, [
      [
        "import_failed",
        { kind: "transactions", format: "statement", step: "read", reason },
      ],
    ]);
  },
);

test("a commit that wrote nothing is told at the commit", async () => {
  renderReview({ rows, session: session() });
  await userEvent.click(screen.getByRole("button", { name: /^import 2/i }));
  poll({ rows, session: session({ canCommit: false, status: "failed" }) });

  assert.deepEqual(
    track.mock.calls.map(([event]) => event),
    ["import_mapped", "import_reviewed", "import_failed"],
  );
  assert.deepEqual(failures(), [["commit", "rows_rejected"]]);
});

test("a refused commit says why once, and the expiry behind it is not a second stop", async () => {
  mocks.commit.mockRejectedValue(refused(409));
  const expiresAt = "2020-01-01T00:00:00Z";
  renderReview({ rows, session: session({ expiresAt }) });
  const commit = screen.getByRole("button", { name: /^import 2/i });
  await userEvent.click(commit);
  await userEvent.click(commit);
  await waitFor(() =>
    assert.deepEqual(failures(), [["commit", "session_expired"]]),
  );
  poll({ rows, session: session({ expiresAt, status: "expired" }) });
  assert.equal(failures().length, 1);
  mocks.commit.mockImplementation(async () => ({}));
});

test("a refused row choice stops the review, a refused cancel is not a failure", async () => {
  mocks.decide.mockRejectedValueOnce(refused(403));
  mocks.cancel.mockRejectedValueOnce(refused(503));
  renderReview({ rows, session: session() });
  await userEvent.click(screen.getAllByRole("checkbox")[0]);
  await waitFor(() =>
    assert.deepEqual(failures(), [["review", "access_denied"]]),
  );
  await userEvent.click(
    screen.getByRole("button", { name: messages["import-review-cancel"] }),
  );
  await waitFor(() => assert.equal(mocks.cancel.mock.calls.length, 1));
  assert.equal(failures().length, 1);
});

test("a review that cannot be loaded is told once, and nothing private with it", () => {
  mocks.error.current = true;
  renderReview(undefined);
  mocks.loadError.current = refused(503);
  poll();
  mocks.loadError.current = refused(503);
  poll();

  assert.deepEqual(failures(), [["read", "server_error"]]);
  assert.ok(!JSON.stringify(track.mock.calls).includes("private"));
});

test("a cancelled import is not a failure", () => {
  renderReview({ rows, session: session({ status: "cancelled" }) });
  assert.deepEqual(track.mock.calls, []);
});

test("an unreadable PDF offers a fresh CSV without resubmitting the document", async () => {
  const change = vi.fn();
  renderReview({ rows, session: pdfSession({ errorCode: "extraction_failed", status: "failed" }) }, vi.fn(), [], change);
  screen.getByText(messages.importRecovery.bankGuide);
  await userEvent.click(screen.getByRole("button", { name: messages.importRecovery.useCsv }));
  assert.deepEqual(change.mock.calls, [["statement"]]);
  assert.equal(mocks.parse.mock.calls.length, 0);
});
