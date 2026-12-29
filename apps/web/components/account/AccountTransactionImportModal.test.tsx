// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import type { Account } from "@/lib/api/account/useAccounts";

import messages from "../../messages/en/common.json";
import AccountTransactionImportModal from "./AccountTransactionImportModal";

const mocks = vi.hoisted(() => ({
  presign: vi.fn(),
  preview: vi.fn(),
  put: vi.fn(async () => ({ status: 200 })),
  createImport: vi.fn(async () => ({ id: "import-1", status: "parsing" })),
  createPdfImport: vi.fn(
    async (): Promise<{
      id: string;
      status: string;
      upload: { key: string; url: string } | null;
    }> => ({
      id: "pdf-1",
      status: "waiting_for_upload",
      upload: {
        key: "account-3-statement-1.pdf",
        url: "https://storage.test/pdf",
      },
    }),
  ),
  startRead: vi.fn(async () => ({ id: "pdf-1", status: "parsing" })),
  cancelImport: vi.fn(async () => ({})),
  toastError: vi.fn(),
  track: vi.fn(),
  reviewAccounts: [] as { accountKey: number }[],
  inbox: null as string | null,
  aiHidden: false,
  statementImport: null as null | {
    maxBytes: number;
    maxPages: number;
    providerKind: string;
  },
  provider: { kind: "anthropic", name: "Anthropic" } as {
    kind: string;
    name: string | null;
  } | null,
  providerEnabled: [] as boolean[],
}));

vi.mock("axios", () => ({ default: { put: mocks.put } }));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}));
vi.mock("@/lib/api/account/useCreateAccountTransactionsCsvUrl", () => ({
  default: () => ({ isPending: false, mutate: mocks.presign }),
}));
vi.mock("@/lib/api/account/usePreviewAccountCsvImport", () => ({
  default: () => ({ isPending: false, mutateAsync: mocks.preview }),
}));
vi.mock("@/lib/api/transaction-import/useTransactionImport", () => ({
  useCancelTransactionImport: () => ({ mutateAsync: mocks.cancelImport }),
  useCreatePdfTransactionImport: () => ({
    isPending: false,
    mutateAsync: mocks.createPdfImport,
  }),
  useCreateTransactionImport: () => ({
    isPending: false,
    mutateAsync: mocks.createImport,
  }),
  useStartTransactionImportRead: () => ({ mutateAsync: mocks.startRead }),
}));
vi.mock("@/lib/api/user/useStatementImportProvider", () => ({
  default: (enabled: boolean) => {
    mocks.providerEnabled.push(enabled);
    return { data: enabled ? mocks.provider : undefined };
  },
}));
vi.mock("@/components/auth/EmailVerificationNotice", () => ({
  default: ({ columnMatch }: { columnMatch?: { onRetry: () => void } }) => (
    <div data-testid="email-verification-notice">
      {columnMatch ? (
        <button type="button" onClick={columnMatch.onRetry}>
          Match again
        </button>
      ) : null}
    </div>
  ),
}));
vi.mock("./TransactionImportReview", () => ({
  default: ({
    accounts,
    importId,
  }: {
    accounts: { accountKey: number }[];
    importId: string;
  }) => {
    mocks.reviewAccounts = accounts;
    return <div data-testid="review">{importId}</div>;
  },
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useSupportEmail: () => mocks.inbox,
  useFeature: () => true,
  useStatementImport: () => mocks.statementImport,
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));
vi.mock("@/lib/api/user-preferences/useAiHidden", () => ({
  default: () => mocks.aiHidden,
}));
vi.mock("@/lib/analytics/track", () => ({ track: mocks.track }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  URL.createObjectURL ??= () => "blob:preview";
  URL.revokeObjectURL ??= () => {};
});
beforeEach(() => {
  mocks.presign.mockReset();
  mocks.preview.mockReset();
  mocks.put.mockClear();
  mocks.createImport.mockClear();
  mocks.createPdfImport.mockClear();
  mocks.startRead.mockClear();
  mocks.cancelImport.mockClear();
  mocks.toastError.mockClear();
  mocks.track.mockClear();
  mocks.aiHidden = false;
  mocks.statementImport = null;
  mocks.provider = { kind: "anthropic", name: "Anthropic" };
  mocks.providerEnabled.length = 0;
});
afterEach(() => cleanup());

function account(
  overrides: Partial<Account> & Pick<Account, "csvImportFormat">,
): Account {
  return {
    accountKey: 3,
    accountName: "Everyday",
    accountFinancialInstitutionKey: null,
    balance: 0,
    currencyKey: { code: "EUR" },
    appuserCurrencyBalance: 0,
    accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
    refreshedAt: null,
    source: "manual",
    isPrivate: false,
    isOwnedByViewer: true,
    ownerFirstName: null,
    myAccess: "owner",
    availableBalance: 0,
    appuserCurrencyAvailableBalance: 0,
    syncStatus: null,
    ...overrides,
  };
}

const manualAccount = account({ csvImportFormat: "generic" });
const unsupportedBankAccount = account({
  accountFinancialInstitutionKey: { displayName: "1822direkt", logoUrl: null },
  csvImportFormat: "generic",
});
const supportedBankAccount = account({
  accountFinancialInstitutionKey: {
    displayName: "Millennium BCP",
    logoUrl: null,
  },
  csvImportFormat: "bank",
});

function renderModal(...accounts: Account[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <AccountTransactionImportModal
          accounts={accounts}
          isOpen
          setOpen={() => {}}
          trigger={null}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** The presign endpoint as the API answers it for the account's format. */
function presignAnswers(isSupportedBank: boolean) {
  mocks.presign.mockImplementation(
    (
      _input: unknown,
      callbacks: { onSuccess: (response: unknown) => Promise<void> },
    ) =>
      void callbacks.onSuccess({
        data: {
          csvImportFormat: isSupportedBank ? "bank" : "generic",
          isSupportedBank,
          key: "account-3-upload.csv",
          presignedUrl: "https://storage.test/upload",
        },
      }),
  );
}

const MAPPING = {
  columns: { amount: 2, date: 0, description: 1 },
  dateFormat: "DMY",
  decimalSeparator: ",",
  headerRowIndex: 0,
  invertAmounts: false,
} as const;

/** The preview endpoint's answer for a file it read. */
function previewOf(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      ambiguousDateFormat: false,
      firstDate: "2026-01-02",
      headers: ["Data", "Descrição", "Montante"],
      invalidRows: 0,
      lastDate: "2026-01-31",
      mapping: MAPPING,
      sample: [
        {
          amount: -12.4,
          currency: "EUR",
          date: "2026-01-02",
          description: "PINGO DOCE",
        },
      ],
      source: "columns",
      totalRows: 42,
      ...overrides,
    },
  };
}

async function pickFile(name: string) {
  const user = userEvent.setup();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input, "no file input");
  await user.upload(input, new File(["Data;Descrição;Montante\n"], name));
  return user;
}

test("a file from any bank is read as soon as it is picked, and is staged for review with the columns found", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(unsupportedBankAccount);

  const user = await pickFile("extrato.csv");

  const preview = await screen.findByTestId("statement-preview");
  assert.ok(preview.textContent?.includes("42 transactions"));
  assert.ok(preview.textContent?.includes("PINGO DOCE"));
  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );

  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "extrato.csv",
      format: "statement",
      key: "account-3-upload.csv",
      mapping: MAPPING,
    },
  ]);
  // Nothing is imported yet: the dialog moves on to the review.
  assert.equal((await screen.findByTestId("review")).textContent, "import-1");
  assert.equal(mocks.toastError.mock.calls.length, 0);
  // Staged is not read yet: only the review can say the file was mapped.
  assert.deepEqual(mocks.track.mock.calls, [
    ["import_started", { kind: "transactions", format: "statement" }],
  ]);
});

test("the review maps a file's accounts to every account the person may write to, another member's shared one too", async () => {
  presignAnswers(false);
  renderModal(
    manualAccount,
    account({
      accountKey: 9,
      accountName: "Joint",
      csvImportFormat: "generic",
      isOwnedByViewer: false,
      myAccess: "write",
      ownerFirstName: "Ana",
    }),
    account({
      accountKey: 10,
      accountName: "Ana's savings",
      csvImportFormat: "generic",
      isOwnedByViewer: false,
      isPrivate: true,
      myAccess: "read",
      ownerFirstName: "Ana",
    }),
  );

  const user = await pickFile("statement.ofx");
  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );

  await screen.findByTestId("review");
  assert.deepEqual(
    mocks.reviewAccounts.map((option) => option.accountKey),
    [3, 9],
  );
});

test("an XLSX labelled as ZIP uploads through the statement picker and waits at preview", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(manualAccount);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([new Uint8Array(3000)], "sample.xlsx", { type: "application/zip" });
  await userEvent.setup().upload(input, file);

  await screen.findByTestId("statement-preview");
  assert.deepEqual(mocks.put.mock.calls, [
    ["https://storage.test/upload", file, { headers: { "Content-Type": "text/csv" } }],
  ]);
  assert.equal(mocks.createImport.mock.calls.length, 0);
  assert.equal(mocks.createPdfImport.mock.calls.length, 0);
});

test("a supported bank's own export is staged without columns", async () => {
  presignAnswers(true);
  mocks.preview.mockResolvedValue(
    previewOf({ bankName: "bcp", mapping: undefined, source: "bank" }),
  );
  renderModal(supportedBankAccount);

  const user = await pickFile("statement.xlsx");
  await screen.findByTestId("statement-preview");
  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );

  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "statement.xlsx",
      format: "statement",
      key: "account-3-upload.csv",
      mapping: undefined,
    },
  ]);
});

test("an OFX/QFX file skips the column preview and is staged as an OFX import", async () => {
  presignAnswers(false);
  renderModal(manualAccount);

  const user = await pickFile("statement.ofx");

  assert.equal(mocks.preview.mock.calls.length, 0);
  assert.ok(screen.getByText(messages["import-ofx-ready"]));
  assert.equal(
    (
      mocks.put.mock.calls[0] as unknown as
        [unknown, unknown, { headers?: Record<string, string> }] | undefined
    )?.[2]?.headers?.["Content-Type"],
    "application/x-ofx",
  );

  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );
  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "statement.ofx",
      format: "ofx",
      key: "account-3-upload.csv",
      mapping: undefined,
    },
  ]);
});

test("a QIF file skips the column preview and is staged as a QIF import", async () => {
  presignAnswers(false);
  renderModal(manualAccount);

  const user = await pickFile("statement.qif");

  assert.equal(mocks.preview.mock.calls.length, 0);
  assert.ok(screen.getByText(messages["import-qif-ready"]));
  assert.equal(
    (
      mocks.put.mock.calls[0] as unknown as
        [unknown, unknown, { headers?: Record<string, string> }] | undefined
    )?.[2]?.headers?.["Content-Type"],
    "application/x-qif",
  );

  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );
  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "statement.qif",
      format: "qif",
      key: "account-3-upload.csv",
      mapping: undefined,
    },
  ]);
});

test("Import from YNAB shows how to export the register, and stages the file as a YNAB import with its name", async () => {
  presignAnswers(false);
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: messages["import-ynab-entry"] }),
  );
  const guide = screen.getByTestId("ynab-export-guide");
  assert.ok(guide.textContent?.includes(messages["import-ynab-guide-unzip"]));

  await pickFile("My Budget as of 2026-02-04 - Register.csv");
  assert.equal(mocks.preview.mock.calls.length, 0, "no column preview");
  assert.ok(screen.getByText(messages["import-ynab-ready"]));

  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );
  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "My Budget as of 2026-02-04 - Register.csv",
      format: "ynab",
      key: "account-3-upload.csv",
      mapping: undefined,
    },
  ]);
});

test("going back from YNAB reads a CSV as a bank statement again", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: messages["import-ynab-entry"] }),
  );
  await user.click(
    screen.getByRole("button", { name: messages["import-statement-back"] }),
  );
  assert.equal(screen.queryByTestId("ynab-export-guide"), null);

  await pickFile("extrato.csv");
  await screen.findByTestId("statement-preview");
  assert.equal(mocks.preview.mock.calls.length, 1);
});

test("Import from Actual Budget shows how to export the transactions, and stages the file as an Actual import with its name", async () => {
  presignAnswers(false);
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: messages["import-actual-entry"] }),
  );
  assert.ok(
    screen.getByRole("heading", { name: messages["import-actual-title"] }),
  );
  const guide = screen.getByTestId("actual-export-guide");
  assert.ok(
    guide.textContent?.includes(messages["import-actual-guide-export"]),
  );
  assert.equal(screen.queryByTestId("ynab-export-guide"), null);

  await pickFile("transactions.csv");
  assert.equal(mocks.preview.mock.calls.length, 0, "no column preview");
  assert.ok(screen.getByText(messages["import-actual-ready"]));

  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );
  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.deepEqual(mocks.createImport.mock.calls[0], [
    {
      accountId: "3",
      fileName: "transactions.csv",
      format: "actual",
      key: "account-3-upload.csv",
      mapping: undefined,
    },
  ]);
});

test("going back from Actual Budget reads a CSV as a bank statement again", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: messages["import-actual-entry"] }),
  );
  await user.click(
    screen.getByRole("button", { name: messages["import-statement-back"] }),
  );
  assert.equal(screen.queryByTestId("actual-export-guide"), null);
  assert.ok(
    screen.getByRole("button", { name: messages["import-ynab-entry"] }),
  );

  await pickFile("extrato.csv");
  await screen.findByTestId("statement-preview");
  assert.equal(mocks.preview.mock.calls.length, 1);
});

test("a file whose columns could not be found cannot be imported until they are picked", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(
    previewOf({
      mapping: { ...MAPPING, columns: { description: 1 } },
      sample: [],
      source: "none",
      totalRows: 0,
    }),
  );
  renderModal(manualAccount);

  await pickFile("export.csv");
  await screen.findByTestId("statement-preview");

  assert.ok(
    screen.getByText(messages["import-statement-source-none"]),
    "asks for the columns",
  );
  assert.equal(
    screen
      .getByRole("button", { name: messages["import-review-start"] })
      .hasAttribute("disabled"),
    true,
  );
});

/** A file only AI could match, read for an account that may not use it. */
const unmatchedPreview = (reason?: string) =>
  previewOf({
    aiNotUsedReason: reason,
    mapping: { ...MAPPING, columns: {} },
    sample: [],
    source: "none",
    totalRows: 0,
  });

async function pickColumn(
  user: ReturnType<typeof userEvent.setup>,
  field: "amount" | "date" | "description",
  header: string,
) {
  await user.click(
    screen.getByRole("combobox", {
      name: messages[`import-statement-column-${field}`],
    }),
  );
  await user.click(await screen.findByRole("option", { name: header }));
}

test("an unverified account is offered the match again, on the same upload and keeping the columns it picked", async () => {
  presignAnswers(false);
  const reason = "email_verification_required";
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview(reason))
    .mockResolvedValueOnce(unmatchedPreview(reason))
    .mockResolvedValueOnce(
      previewOf({
        mapping: {
          ...MAPPING,
          columns: { amount: 2, date: 1, description: 0 },
        },
        source: "model",
      }),
    )
    .mockResolvedValueOnce(previewOf({ source: "person" }));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");
  await pickColumn(user, "description", "Descrição");

  // Not verified yet: the notice and the picked column stay.
  await user.click(screen.getByRole("button", { name: "Match again" }));
  await waitFor(() => assert.equal(mocks.preview.mock.calls.length, 2));
  assert.ok(screen.getByTestId("email-verification-notice"));
  assert.match(
    screen.getByRole("combobox", {
      name: messages["import-statement-column-description"],
    }).textContent ?? "",
    /Descrição/,
  );

  // Verified: the match gave the picked column to the date, which is then the person's to pick.
  await user.click(screen.getByRole("button", { name: "Match again" }));
  await waitFor(() =>
    assert.equal(screen.queryByTestId("email-verification-notice"), null),
  );
  await pickColumn(user, "date", "Data");
  await waitFor(() => assert.equal(mocks.preview.mock.calls.length, 4));

  assert.deepEqual(mocks.preview.mock.calls[2]?.[0], {
    accountId: "3",
    key: "account-3-upload.csv",
  });
  assert.deepEqual(mocks.preview.mock.calls[3]?.[0].mapping.columns, {
    amount: 2,
    date: 0,
    description: 1,
  });
  assert.equal(mocks.put.mock.calls.length, 1);
});

test("a match that comes back complete is read with the person's own column in it", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("email_verification_required"))
    .mockResolvedValueOnce(
      previewOf({
        headers: ["Data", "Descrição", "Montante", "Notas"],
        source: "model",
      }),
    )
    .mockResolvedValueOnce(previewOf({ source: "person" }));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");
  await pickColumn(user, "date", "Data");

  await user.click(screen.getByRole("button", { name: "Match again" }));

  await screen.findByText("PINGO DOCE");
  assert.deepEqual(
    mocks.preview.mock.calls.at(-1)?.[0].mapping.columns,
    MAPPING.columns,
  );
});

test("a failed new try leaves the pickers and what was picked", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("email_verification_required"))
    .mockRejectedValueOnce(new Error("offline"));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");
  await pickColumn(user, "description", "Descrição");

  await user.click(screen.getByRole("button", { name: "Match again" }));

  await screen.findByText(messages["import-columns-match-failed"]);
  assert.match(
    screen.getByRole("combobox", {
      name: messages["import-statement-column-description"],
    }).textContent ?? "",
    /Descrição/,
  );
});

test("a match that AI could not make says so, and can be tried again on the same upload", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("email_verification_required"))
    .mockResolvedValueOnce(unmatchedPreview())
    .mockResolvedValueOnce(previewOf({ source: "model" }));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");

  await user.click(screen.getByRole("button", { name: "Match again" }));
  await screen.findByText(messages["import-columns-match-failed"]);
  await user.click(
    screen.getByRole("button", {
      name: messages.emailVerification.retryColumns,
    }),
  );

  await screen.findByText("PINGO DOCE");
  assert.equal(screen.queryByTestId("column-match-failed"), null);
  assert.equal(mocks.put.mock.calls.length, 1);
});

test("a match whose read fails is kept, and only the read is repeated", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("email_verification_required"))
    .mockResolvedValueOnce(
      previewOf({
        headers: ["Data", "Descrição", "Montante", "Notas"],
        mapping: {
          ...MAPPING,
          columns: { amount: 2, date: 0, description: 3 },
        },
        source: "model",
      }),
    )
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(previewOf({ source: "person" }));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");
  await pickColumn(user, "description", "Descrição");

  await user.click(screen.getByRole("button", { name: "Match again" }));
  await screen.findByText(messages["import-columns-read-failed"]);
  assert.equal(
    screen.queryByText(messages["import-statement-source-person"]) === null,
    true,
    "nothing was read, so it does not say it was",
  );
  assert.equal(
    screen
      .getByText(messages["import-statement-adjust"])
      .closest("details")
      ?.hasAttribute("open"),
    true,
    "the pickers stay open",
  );
  assert.match(
    screen.getByRole("combobox", {
      name: messages["import-statement-column-amount"],
    }).textContent ?? "",
    /Montante/,
  );
  await user.click(
    screen.getByRole("button", { name: messages["import-columns-read-again"] }),
  );

  await screen.findByText("PINGO DOCE");
  assert.equal(mocks.preview.mock.calls.length, 4);
  // Every read after the match names the columns, so none of them asks AI again.
  for (const call of mocks.preview.mock.calls.slice(2)) {
    assert.deepEqual(call[0].mapping.columns, {
      amount: 2,
      date: 0,
      description: 1,
    });
  }
});

test("a reason this app does not know shows no notice", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValueOnce(unmatchedPreview("something_new"));
  renderModal(manualAccount);
  await pickFile("export.csv");
  await screen.findByTestId("statement-preview");

  assert.equal(screen.queryByTestId("ai-allowance-notice"), null);
  assert.equal(screen.queryByTestId("email-verification-notice"), null);
});

test("the columns can be picked by hand without verifying the email", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("email_verification_required"))
    .mockResolvedValue(previewOf({ source: "person" }));
  renderModal(manualAccount);
  const user = await pickFile("export.csv");
  await screen.findByTestId("email-verification-notice");
  await pickColumn(user, "date", "Data");
  await pickColumn(user, "description", "Descrição");
  await pickColumn(user, "amount", "Montante");

  await screen.findByText("PINGO DOCE");
  assert.equal(screen.queryByTestId("email-verification-notice"), null);
  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );
  await screen.findByTestId("review");
});

test("a used-up allowance is explained, and no reason shows no notice", async () => {
  presignAnswers(false);
  mocks.preview
    .mockResolvedValueOnce(unmatchedPreview("ai_allowance_exhausted"))
    .mockResolvedValueOnce(unmatchedPreview());
  renderModal(manualAccount);
  await pickFile("export.csv");
  await screen.findByTestId("ai-allowance-notice");
  cleanup();

  renderModal(manualAccount);
  await pickFile("export.csv");
  await screen.findByTestId("statement-preview");
  assert.equal(screen.queryByTestId("ai-allowance-notice"), null);
  assert.equal(screen.queryByTestId("email-verification-notice"), null);
});

test("offers no closed account to import into, nor starts on one", async () => {
  renderModal(
    {
      ...manualAccount,
      accountKey: 6,
      accountName: "Old savings",
      closed: true,
    },
    { ...manualAccount, accountKey: 8, accountName: "Cash" },
    { ...manualAccount, accountKey: 9, accountName: "Card" },
  );
  const user = userEvent.setup();

  const selector = screen.getAllByRole("combobox")[0];
  assert.equal(selector.textContent, "Cash");
  await user.click(selector);
  const options = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  assert.deepEqual(options, ["Cash", "Card"]);
});

test("picking another account uploads the file again for that account", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(
    { ...unsupportedBankAccount, accountKey: 7, accountName: "1822" },
    { ...manualAccount, accountKey: 8, accountName: "Cash" },
  );

  const user = await pickFile("extrato.csv");
  await screen.findByTestId("statement-preview");
  await user.click(screen.getAllByRole("combobox")[0]);
  await user.click(await screen.findByRole("option", { name: "Cash" }));

  await waitFor(() => assert.equal(mocks.presign.mock.calls.length, 2));
  assert.deepEqual(mocks.presign.mock.calls[1][0], { accountId: "8" });
  await waitFor(() => assert.equal(mocks.preview.mock.calls.length, 2));
  assert.equal(mocks.preview.mock.calls[1][0].accountId, "8");
});

const STATEMENT_IMPORT = {
  maxBytes: 10 * 1024 * 1024,
  maxPages: 20,
  providerKind: "anthropic",
};

const pdfEntry = () =>
  screen.queryByRole("button", { name: messages["import-pdf-entry"] });

async function pickPdf(user: ReturnType<typeof userEvent.setup>, size = 2048) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input, "no file input");
  await user.upload(
    input,
    new File([new Uint8Array(size)], "September.pdf", {
      type: "application/pdf",
    }),
  );
}

test("PDF statement import is offered only when the server has a model for it and the person has not hidden AI", () => {
  renderModal(manualAccount);
  assert.equal(pdfEntry(), null, "no model on the server");
  cleanup();

  mocks.statementImport = STATEMENT_IMPORT;
  mocks.aiHidden = true;
  renderModal(manualAccount);
  assert.equal(pdfEntry(), null, "AI hidden");
  cleanup();

  mocks.aiHidden = false;
  renderModal(manualAccount);
  assert.ok(pdfEntry());
});

test("a PDF statement names the provider its pages go to, uploads only on import, and opens the review once the read starts", async () => {
  mocks.statementImport = STATEMENT_IMPORT;
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(pdfEntry()!);
  const consent = screen.getByTestId("pdf-statement-consent");
  assert.ok(consent.textContent?.includes("Anthropic"));
  assert.ok(
    screen.getByRole("heading", { name: messages["import-pdf-title"] }),
  );

  await pickPdf(user);
  assert.deepEqual(mocks.track.mock.calls, [["import_started", { kind: "transactions", format: "pdf" }]]);
  assert.equal(mocks.presign.mock.calls.length, 0, "no CSV upload");
  assert.equal(mocks.createPdfImport.mock.calls.length, 0, "nothing spent yet");

  await user.click(
    screen.getByRole("button", { name: messages["import-pdf-read"] }),
  );
  await waitFor(() => assert.ok(screen.getByTestId("review")));
  assert.deepEqual(mocks.createPdfImport.mock.calls[0], [
    { accountId: "3", contentLength: 2048, fileName: "September.pdf" },
  ]);
  const [url, , config] = mocks.put.mock.calls[0] as unknown as [
    string,
    File,
    { headers: Record<string, string> },
  ];
  assert.equal(url, "https://storage.test/pdf");
  assert.equal(config.headers["Content-Type"], "application/pdf");
  assert.deepEqual(mocks.startRead.mock.calls[0], ["pdf-1"]);
  assert.equal(screen.getByTestId("review").textContent, "pdf-1");
  assert.equal(mocks.createImport.mock.calls.length, 0);
  assert.deepEqual(mocks.track.mock.calls, [
    ["import_started", { kind: "transactions", format: "pdf" }],
  ]);
});

test("a PDF statement the upload fails for closes its import and says so", async () => {
  mocks.statementImport = STATEMENT_IMPORT;
  mocks.put.mockRejectedValueOnce(new Error("network"));
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(pdfEntry()!);
  await pickPdf(user);
  await user.click(
    screen.getByRole("button", { name: messages["import-pdf-read"] }),
  );
  await waitFor(() =>
    assert.ok(screen.getByText(messages["import-pdf-upload-failed"])),
  );
  assert.deepEqual(mocks.cancelImport.mock.calls[0], [
    { id: "pdf-1", input: undefined },
  ]);
  assert.equal(mocks.startRead.mock.calls.length, 0);
  assert.equal(screen.queryByTestId("review"), null);
  assert.deepEqual(mocks.track.mock.calls, [
    ["import_started", { kind: "transactions", format: "pdf" }],
    [
      "import_failed",
      {
        kind: "transactions",
        format: "pdf",
        step: "upload",
        phase: "file_put",
        reason: "unknown",
      },
    ],
  ]);
});

test("trying the same PDF again is the same import, and another file a new one", async () => {
  mocks.statementImport = STATEMENT_IMPORT;
  const refused = { response: { status: 503, data: {} } };
  mocks.createPdfImport
    .mockRejectedValueOnce(refused)
    .mockRejectedValueOnce(refused);
  renderModal(manualAccount);
  const user = userEvent.setup();
  await user.click(pdfEntry()!);
  await pickPdf(user);
  const press = () =>
    user.click(
      screen.getByRole("button", { name: messages["import-pdf-read"] }),
    );
  const names = () => mocks.track.mock.calls.map(([event]) => event);
  await press();
  await screen.findByText(messages["toast-import-transactions-error"]);
  await press();
  await waitFor(() =>
    assert.equal(mocks.createPdfImport.mock.calls.length, 2),
  );
  await screen.findByText(messages["toast-import-transactions-error"]);
  assert.deepEqual(names(), ["import_started", "import_failed"]);

  await user.click(screen.getByRole("button", { name: /remove file/i }));
  await pickPdf(user);
  await press();
  await screen.findByTestId("review");
  assert.deepEqual(names(), [
    "import_started",
    "import_failed",
    "import_started",
  ]);
});

test("a PDF session without an upload link reports storage without uploading or starting its read", async () => {
  mocks.statementImport = STATEMENT_IMPORT;
  mocks.createPdfImport.mockResolvedValueOnce({
    id: "pdf-1",
    status: "waiting_for_upload",
    upload: null,
  });
  renderModal(manualAccount);
  const user = userEvent.setup();
  await user.click(pdfEntry()!);
  await pickPdf(user);
  await user.click(
    screen.getByRole("button", { name: messages["import-pdf-read"] }),
  );
  await screen.findByText(messages["import-pdf-upload-failed"]);
  assert.deepEqual(mocks.track.mock.calls[1], [
    "import_failed",
    {
      kind: "transactions",
      format: "pdf",
      step: "upload",
      phase: "file_put",
      reason: "storage",
    },
  ]);
  assert.equal(mocks.put.mock.calls.length, 0);
  assert.equal(mocks.startRead.mock.calls.length, 0);
  assert.deepEqual(mocks.cancelImport.mock.calls, [
    [{ id: "pdf-1", input: undefined }],
  ]);
});

test.each([
  ["email_verification_required", 403, "verification_required"],
  ["ai_allowance_exhausted", 403, "allowance_exhausted"],
  ["statement_too_large", 400, "size_limit"],
  ["RATE_LIMITED", 429, "rate_limited"],
  ["private-file.pdf", 500, "server_error"],
])(
  "PDF presign failures classify %s without sending response or file data",
  async (code, status, reason) => {
    mocks.statementImport = STATEMENT_IMPORT;
    mocks.createPdfImport.mockRejectedValueOnce({
      message: "private account balance 100",
      config: { url: "https://storage.example/private" },
      response: {
        status,
        data: { code, message: "September.pdf", id: "private-id" },
      },
    });
    renderModal(manualAccount);
    const user = userEvent.setup();
    await user.click(pdfEntry()!);
    await pickPdf(user);
    await user.click(
      screen.getByRole("button", { name: messages["import-pdf-read"] }),
    );
    await waitFor(() => assert.equal(mocks.track.mock.calls.length, 2));
    assert.deepEqual(mocks.track.mock.calls, [
      ["import_started", { kind: "transactions", format: "pdf" }],
      [
        "import_failed",
        {
          kind: "transactions",
          format: "pdf",
          step: "upload",
          phase: "presign",
          reason,
        },
      ],
    ]);
    assert.equal(mocks.put.mock.calls.length, 0);
    assert.equal(mocks.startRead.mock.calls.length, 0);
    assert.equal(mocks.cancelImport.mock.calls.length, 0);
  },
);

test.each([
  ["file_put", "storage"],
  ["import_start", "server_error"],
])(
  "PDF %s failures stay distinct and preserve cancellation and the visible error",
  async (phase, reason) => {
    mocks.statementImport = STATEMENT_IMPORT;
    const error = {
      response: {
        status: 503,
        data: { message: "September.pdf private balance" },
      },
    };
    if (phase === "file_put") mocks.put.mockRejectedValueOnce(error);
    else mocks.startRead.mockRejectedValueOnce(error);
    renderModal(manualAccount);
    const user = userEvent.setup();
    await user.click(pdfEntry()!);
    await pickPdf(user);
    await user.click(
      screen.getByRole("button", { name: messages["import-pdf-read"] }),
    );
    await screen.findByText(messages["import-pdf-upload-failed"]);
    assert.deepEqual(mocks.track.mock.calls, [
      ["import_started", { kind: "transactions", format: "pdf" }],
      [
        "import_failed",
        { kind: "transactions", format: "pdf", step: "upload", phase, reason },
      ],
    ]);
    assert.deepEqual(mocks.cancelImport.mock.calls, [
      [{ id: "pdf-1", input: undefined }],
    ]);
    assert.equal(
      mocks.startRead.mock.calls.length,
      phase === "file_put" ? 0 : 1,
    );
    assert.equal(screen.queryByTestId("review"), null);
  },
);

test.each(["presign", "file_put", "import_start"])(
  "statement %s failures preserve their legacy step and scrub private details",
  async (phase) => {
    const error = {
      response: {
        status: 429,
        data: { message: "private.csv balance 100", code: "RATE_LIMITED" },
      },
    };
    if (phase === "presign") {
      mocks.presign.mockImplementation((_input, callbacks) =>
        callbacks.onError(error),
      );
    } else {
      presignAnswers(false);
      if (phase === "file_put") mocks.put.mockRejectedValueOnce(error);
      else mocks.createImport.mockRejectedValueOnce(error);
    }
    renderModal(manualAccount);
    const user = await pickFile("private.ofx");
    if (phase === "import_start") {
      await screen.findByText(messages["import-ofx-ready"]);
      await user.click(
        screen.getByRole("button", { name: messages["import-review-start"] }),
      );
    }
    await waitFor(() => assert.equal(mocks.track.mock.calls.length, 2));
    assert.deepEqual(mocks.track.mock.calls, [
      ["import_started", { kind: "transactions", format: "ofx" }],
      [
        "import_failed",
        {
          kind: "transactions",
          format: "ofx",
          step: phase === "import_start" ? "read" : "upload",
          phase,
          reason: "rate_limited",
        },
      ],
    ]);
  },
);

test("a household that used today's statement imports is told when they come back", async () => {
  mocks.statementImport = STATEMENT_IMPORT;
  mocks.createPdfImport.mockRejectedValueOnce({
    response: { data: { code: "ai_allowance_exhausted" }, status: 403 },
  });
  renderModal(manualAccount);
  const user = userEvent.setup();

  await user.click(pdfEntry()!);
  await pickPdf(user);
  await user.click(
    screen.getByRole("button", { name: messages["import-pdf-read"] }),
  );
  await waitFor(() => assert.ok(screen.getByTestId("ai-allowance-notice")));
  assert.equal(mocks.put.mock.calls.length, 0);
});

test("an OpenAI-compatible provider is named generically, and the profile is read only once PDF import is chosen", async () => {
  mocks.statementImport = {
    ...STATEMENT_IMPORT,
    providerKind: "openai-compatible",
  };
  mocks.provider = { kind: "openai-compatible", name: null };
  renderModal(manualAccount);
  assert.ok(
    !mocks.providerEnabled.includes(true),
    "not read before PDF import is chosen",
  );

  await userEvent.setup().click(pdfEntry()!);
  const consent = screen.getByTestId("pdf-statement-consent");
  assert.ok(
    consent.textContent?.includes(messages["import-pdf-consent-configured"]),
  );
  assert.ok(mocks.providerEnabled.includes(true));
});

test.each([
  ["ofx", "import-ofx-ready"],
  ["qif", "import-qif-ready"],
  ["ynab", "import-ynab-ready"],
] as const)(
  "a file whose content is %s skips the columns, whatever its name",
  async (format, ready) => {
    presignAnswers(false);
    mocks.preview.mockResolvedValue({
      data: {
        ambiguousDateFormat: false,
        format,
        headers: [],
        invalidRows: 0,
        sample: [],
        source: "none",
        totalRows: 0,
      },
    });
    renderModal(manualAccount);

    const user = await pickFile("export.csv");
    assert.ok(await screen.findByText(messages[ready]));
    assert.equal(screen.queryByTestId("statement-preview"), null);
    await user.click(
      screen.getByRole("button", { name: messages["import-review-start"] }),
    );

    await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
    assert.deepEqual(mocks.createImport.mock.calls[0], [
      {
        accountId: "3",
        fileName: "export.csv",
        format,
        key: "account-3-upload.csv",
        mapping: undefined,
      },
    ]);
  },
);

test("the WonderMoney CSV template is previewed without columns and staged without a mapping", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(
    previewOf({
      format: "generic-csv",
      headers: [],
      mapping: undefined,
      source: "bank",
    }),
  );
  renderModal(manualAccount);

  const user = await pickFile("template.csv");
  const preview = await screen.findByTestId("statement-preview");
  assert.ok(
    preview.textContent?.includes(messages["import-statement-source-template"]),
  );
  assert.equal(screen.queryByText(messages["import-statement-adjust"]), null);
  await user.click(
    screen.getByRole("button", { name: messages["import-review-start"] }),
  );

  await waitFor(() => assert.equal(mocks.createImport.mock.calls.length, 1));
  assert.equal(
    (
      mocks.createImport.mock.calls[0] as unknown[] as { mapping?: unknown }[]
    )[0].mapping,
    undefined,
  );
});

test.each([
  ["generic-csv", 1, true],
  ["generic-csv", 0, false],
  ["statement", 1, false],
] as const)(
  "a %s file with no readable row and %i unreadable goes on to the review: %s",
  async (format, invalidRows, goesOn) => {
    presignAnswers(false);
    mocks.preview.mockResolvedValue(
      previewOf({
        format,
        invalidRows,
        mapping: format === "statement" ? MAPPING : undefined,
        sample: [],
        source: format === "statement" ? "person" : "bank",
        totalRows: 0,
      }),
    );
    renderModal(manualAccount);

    const user = await pickFile("template.csv");
    await screen.findByTestId("statement-preview");
    const review = screen.getByRole("button", {
      name: messages["import-review-start"],
    });
    assert.equal(review.hasAttribute("disabled"), !goesOn);
    // A template with no row at all has nothing to show or to correct.
    assert.deepEqual(
      importFailures().map(([, stop]) => stop.reason),
      format === "generic-csv" && !goesOn ? ["empty_file"] : [],
    );
    if (!goesOn) return;
    await user.click(review);
    assert.ok(await screen.findByTestId("review"));
  },
);

const importFailures = () =>
  mocks.track.mock.calls.filter(([event]) => event === "import_failed");

test.each([
  [400, "import_file_too_many_rows", "too_many_rows"],
  [400, "import_file_too_many_columns", "too_many_columns"],
  [400, "import_file_columns_not_found", "columns_not_found"],
  [400, "import_file_unsupported", "unsupported_file"],
  [400, "import_file_unreadable", "unreadable"],
  [400, "bad_request", "unknown"],
  [403, "forbidden", "access_denied"],
  [503, undefined, "server_error"],
])(
  "a preview refused with %s %s is a failed read with its reason",
  async (status, code, reason) => {
    presignAnswers(false);
    mocks.preview.mockRejectedValueOnce({
      response: { data: { code, message: "private.csv" }, status },
    });
    renderModal(manualAccount);
    await pickFile("private.csv");
    const alert = await screen.findByRole("alert");
    if (reason === "too_many_rows") assert.match(alert.textContent ?? "", /shorter period/i);
    if (reason === "too_many_columns") assert.match(alert.textContent ?? "", /too many columns/i);
    if (reason === "columns_not_found") assert.match(alert.textContent ?? "", /separate columns/i);

    await waitFor(() =>
      assert.deepEqual(importFailures(), [
        [
          "import_failed",
          { kind: "transactions", format: "statement", step: "read", reason },
        ],
      ]),
    );
  },
);

test("columns the person still has to pick are not a failure", async () => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(
    previewOf({
      mapping: { ...MAPPING, columns: { date: 0 } },
      sample: [],
      source: "none",
      totalRows: 0,
    }),
  );
  renderModal(manualAccount);
  await pickFile("extrato.csv");
  await screen.findByTestId("statement-preview");
  assert.deepEqual(importFailures(), []);
});

test.each([
  ["a ZIP archive", new File(["x"], "private.zip", { type: "application/zip" }), "unsupported_file"],
  ["a ZIP labelled as CSV", new File(["x"], "private.csv", { type: "application/zip" }), "unsupported_file"],
  ["a PDF labelled as XLSX", new File(["x"], "private.xlsx", { type: "application/pdf" }), "unsupported_file"],
  ["an oversized workbook", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "private.xlsx", { type: "application/zip" }), "size_limit"],
  ["a type it does not read", new File(["x"], "private.zip"), "unsupported_file"],
  [
    "a file over the limit",
    new File([new Uint8Array(5 * 1024 * 1024 + 1)], "private.csv", {
      type: "text/csv",
    }),
    "size_limit",
  ],
])("%s is refused at the upload, before any request", async (_case, file, reason) => {
  renderModal(manualAccount);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  await userEvent.setup({ applyAccept: false }).upload(input!, file);

  await waitFor(() => assert.equal(importFailures().length, 1));
  const source = { kind: "transactions", format: "statement" };
  assert.deepEqual(mocks.track.mock.calls, [
    ["import_started", source],
    ["import_failed", { ...source, step: "upload", reason }],
    ...(reason === "unsupported_file" ? [["in_app_nudge_interacted", { action: "shown", nudge: "import_guidance" }]] : []),
  ]);
  assert.equal(mocks.presign.mock.calls.length, 0);
});

test("an unsupported file offers a clean switch to PDF and a format-only feedback draft", async () => {
  mocks.statementImport = { maxBytes: 5000000, maxPages: 12, providerKind: "anthropic" };
  mocks.inbox = "help@example.test";
  renderModal(manualAccount);
  const user = userEvent.setup({ applyAccept: false });
  await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["x"], "private.zip"));
  const link = await screen.findByRole("link", { name: messages.importRecovery.feedback });
  assert.equal(decodeURIComponent(link.getAttribute("href")!), "mailto:help@example.test?subject=Import help – Bank CSV");
  await user.click(screen.getByRole("button", { name: messages.importRecovery.usePdf }));
  screen.getByText(messages["import-pdf-title"]);
  assert.equal(mocks.createPdfImport.mock.calls.length, 0);
  assert.equal(JSON.stringify(mocks.track.mock.calls).includes("private"), false);
  mocks.inbox = null;
});

test("an uncertain decimal mark is visible and a correction is previewed before staging", async () => {
  presignAnswers(false);
  const corrected = { ...MAPPING, decimalSeparator: "." };
  mocks.preview
    .mockResolvedValueOnce(previewOf({ ambiguousDecimalSeparator: true }))
    .mockResolvedValueOnce(previewOf({
      ambiguousDecimalSeparator: true,
      mapping: corrected,
      sample: [{ amount: -1.234, currency: "EUR", date: "2026-01-02", description: "Test" }],
      source: "person",
    }));
  renderModal(manualAccount);
  const user = await pickFile("example.csv");
  await screen.findByText(/decimal comma/i);
  await user.click(screen.getByRole("combobox", { name: messages["import-statement-number-format"] }));
  await user.click(await screen.findByRole("option", { name: "1,234.56" }));
  await screen.findByText(/decimal point/i);
  assert.match(screen.getByTestId("statement-preview").textContent ?? "", /1\.234/);
  assert.equal(mocks.createImport.mock.calls.length, 0);
  await user.click(screen.getByRole("button", { name: messages["import-review-start"] }));
  await screen.findByTestId("review");
  assert.deepEqual((mocks.createImport.mock.calls[0] as unknown as [{ mapping: unknown }])[0].mapping, corrected);
  assert.equal(mocks.presign.mock.calls.length, 1);
});

test.each([
  [new File([], "private.csv"), /empty/i],
  [new File(["x"], "private.zip", { type: "application/octet-stream" }), /file type/i],
  [new File(["x"], "private.pdf", { type: "text/plain" }), /file type/i],
])("a local refusal explains how to retry and clears on a valid choice (%#)", async (file, message) => {
  presignAnswers(false);
  mocks.preview.mockResolvedValue(previewOf());
  renderModal(manualAccount);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.setup({ applyAccept: false }).upload(input, file);
  assert.match((await screen.findByRole("alert")).textContent ?? "", message);
  assert.equal(mocks.presign.mock.calls.length, 0);
  assert.equal(JSON.stringify(mocks.track.mock.calls).includes("private"), false);
  await pickFile("new.csv");
  await screen.findByTestId("statement-preview");
  assert.equal(screen.queryByRole("alert"), null);
});
