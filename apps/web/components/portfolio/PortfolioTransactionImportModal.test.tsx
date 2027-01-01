// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, onTestFinished, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioTransactionImportModal from "./PortfolioTransactionImportModal";

const server = vi.hoisted(() => ({
  suggestionRequests: [] as unknown[],
  suggestions: [] as Record<string, unknown>[],
  suggestion: undefined as unknown,
  posts: [] as string[],
  /** The columns each confirmation sent. */
  mapped: [] as unknown[],
  /** Every POST, refused or not. */
  attempts: 0,
  /** Set while the preview cannot be read, with the HTTP status. */
  previewRefusal: undefined as number | undefined,
  uploads: 0,
  /** Requests that fail, by the end of their path (`upload` for the file itself), with the HTTP status. */
  refusals: {} as Record<string, number>,
  /** The preview once its columns are confirmed, or from the start with `skipMapping`. */
  outcome: undefined as
    | undefined
    | { status: string; summary?: Record<string, unknown> },
  skipMapping: false,
  track: vi.fn(),
}));

function refuse(path: string) {
  const key = Object.keys(server.refusals).find((end) => path.endsWith(end));
  if (key)
    throw {
      response: {
        data: { message: "private.csv" },
        status: server.refusals[key],
      },
    };
}

const SUGGEST = "/v1/portfolio-import-sessions/11/column-mapping/suggest";

vi.mock("@/lib/api/api", () => ({
  default: {
    get: async (url: string) => {
      if (!url.includes("/portfolio-import-sessions/11"))
        return { data: { brokers: [], portfolios: [] } };
      if (server.previewRefusal)
        throw { response: { data: {}, status: server.previewRefusal } };
      const outcome =
        server.skipMapping ||
        server.posts.some((post) => post.endsWith("/column-mapping"))
          ? server.outcome
          : undefined;
      return {
        data: {
          aiMappingAvailable: true,
          assetGroups: [],
          columnMapping: server.suggestion
            ? { suggestion: server.suggestion }
            : server.posts.includes(SUGGEST)
              ? { warning: "unavailable" }
              : undefined,
          importSessionId: 11,
          importType: "trades",
          limits: { rowsPerBucket: 25 },
          portfolioId: 7,
          rows: { duplicate: [], invalid: [], needsAssetReview: [], ready: [] },
          status: outcome?.status ?? "needs_column_mapping",
          summary: {
            duplicateRows: 0,
            invalidRows: 0,
            needsAssetReviewRows: 0,
            readyRows: 0,
            skippedRows: 0,
            totalRows: 1,
            ...outcome?.summary,
          },
        },
      };
    },
    patch: async (url: string, body: unknown) => {
      refuse(url);
      server.posts.push(url);
      server.mapped.push(body);
      return { data: {} };
    },
    post: async (url: string, body: unknown) => {
      server.attempts += 1;
      refuse(url);
      server.posts.push(url);
      if (url.endsWith("/confirm"))
        server.outcome = { status: "succeeded", summary: { importedRows: 1 } };
      if (url === SUGGEST) {
        server.suggestionRequests.push(body);
        const answer = server.suggestions.shift() ?? {};
        server.suggestion = answer.columnMapping;
        return { data: answer };
      }
      return {
        data: {
          correlationId: "c",
          importSessionId: 11,
          s3Bucket: "b",
          s3Key: "k",
          status: "waiting_for_upload",
          uploadUrl: "https://storage.test/upload",
        },
      };
    },
  },
}));
vi.mock("axios", async (importOriginal) => {
  const upload = async () => {
    refuse("upload");
    server.uploads += 1;
    return { status: 200 };
  };
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: Object.assign(upload, { post: upload, put: upload }),
  };
});
vi.mock("@/lib/api/instance/useInstance", () => ({ useSupportEmail: () => null, useFeature: () => true }));
vi.mock("@/lib/analytics/track", () => ({ track: server.track }));
vi.mock("@/lib/auth/client", () => ({ authClient: {} }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ email: "ana@example.test" }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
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
  server.posts = [];
  server.mapped = [];
  server.suggestionRequests = [];
  server.attempts = 0;
  server.previewRefusal = undefined;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server.suggestion = undefined;
  server.suggestions = [];
  server.uploads = 0;
  server.refusals = {};
  server.outcome = undefined;
  server.skipMapping = false;
  server.track.mockClear();
});
afterEach(cleanup);

const m = messages as unknown as Record<string, string>;

let client: QueryClient;

function renderModal(props: Partial<ComponentProps<typeof PortfolioTransactionImportModal>> = {}) {
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioTransactionImportModal
          defaultPortfolioId="7"
          isOpen
          setOpen={() => {}}
          trigger={null}
          {...props}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

async function selectFile(file = new File(["Booked on,Paper,Units,Cost each\n"], "trades.csv", { type: "text/csv" })) {
  const user = renderModal();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input, "no file input");
  await user.upload(input, file);
  return user;
}

test("selection starts a private import before any upload", async () => {
  await selectFile();
  assert.deepEqual(server.track.mock.calls, [["import_started", source]]);
  assert.equal(server.attempts, 0);
});

async function analyze(file?: File) {
  const user = await selectFile(file);
  await user.click(
    screen.getByRole("button", { name: m["portfolio-import-upload-analyze"] }),
  );
  return user;
}

/** Picks a file and takes it to the column step. */
async function toColumnStep() {
  const user = await analyze();
  await screen.findByText(m["portfolio-import-column-mapping-title"]);
  await waitFor(() => assert.ok(server.posts.includes(SUGGEST)));
  return user;
}

/** The picker beside a field's label. */
function picker(labelKey: string) {
  const row = screen.getByText(m[labelKey]).closest("div.grid");
  assert.ok(row instanceof HTMLElement);
  return within(row).getByRole("combobox");
}

test("an unverified account can match again on the same upload, keeping the columns it picked", async () => {
  const blocked = {
    aiNotUsedReason: "email_verification_required",
    importSessionId: 11,
    mappingSource: "disabled",
    status: "needs_column_mapping",
    warning: "unavailable",
  };
  server.suggestions = [
    blocked,
    blocked,
    {
      columnMapping: {
        columnMapping: { quantity: "Units", ticker: "Paper", transactionDate: "Booked on" },
      },
      importSessionId: 11,
      mappingSource: "llm",
      status: "needs_column_mapping",
    },
  ];
  const user = await toColumnStep();
  await screen.findByTestId("email-verification-notice");
  assert.equal(
    screen.queryByText(m["portfolio-import-column-warning-title"]),
    null,
  );

  // The person gives "Cost each" to the quantity, which AI will want for "Units".
  await user.click(picker("portfolio-import-column-quantity"));
  await user.click(await screen.findByRole("option", { name: "Cost each" }));

  const retry = () =>
    screen.getByRole("button", { name: messages.emailVerification.retryColumns });
  await user.click(retry());
  await screen.findByText(messages.emailVerification.notVerifiedYet);
  assert.match(picker("portfolio-import-column-quantity").textContent ?? "", /Cost each/);

  await user.click(retry());
  await waitFor(() =>
    assert.equal(screen.queryByTestId("email-verification-notice"), null),
  );
  await user.click(await screen.findByRole("button", { name: /more fields/i }));
  await waitFor(() =>
    assert.match(
      picker("portfolio-import-column-transaction-date").textContent ?? "",
      /Booked on/,
    ),
  );
  assert.match(picker("portfolio-import-column-quantity").textContent ?? "", /Cost each/);
  assert.equal(server.uploads, 1);
});

/** A layout this household saved before: the file names neither the currency nor the side of a trade. */
const savedLayout = {
  columnMapping: { quantity: "Units", ticker: "Paper", transactionDate: "Booked on", unitPrice: "Cost each" },
  fixedValues: { currency: "USD", transactionType: "SELL" },
  layout: { dataStartRowIndex: 1, headerRowIndex: 0 },
  transformations: { quantitySignIndicatesDirection: true },
};

/** Waits for the focus. It compares in place: an assertion on two elements prints the whole page. */
const keyboardOn = (control: () => Element | null) =>
  waitFor(() => assert.ok(document.activeElement === control(), `the focus is on ${document.activeElement?.tagName}`));

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: m["portfolio-import-column-mapping-save"] }));

test("a saved layout fills in its fixed currency and direction, and saving sends them back", async () => {
  server.suggestions = [{ columnMapping: savedLayout }];
  const user = await toColumnStep();
  // Neither is a column of the file, so both are in view without opening the folded fields.
  await waitFor(() =>
    assert.match(picker("portfolio-import-column-currency").textContent ?? "", /USD/),
  );
  assert.equal(screen.queryByText(m["portfolio-import-column-quantity"]), null);
  assert.equal(
    picker("portfolio-import-column-transaction-type").textContent,
    m["portfolio-import-column-use-fixed-sell"],
  );

  await save(user);

  await waitFor(() => assert.equal(server.mapped.length, 1));
  assert.deepEqual(server.mapped[0], { ...savedLayout, derivedValues: {} });
});

test("a reopened import starts from the fixed currency and direction it was suggested, and a picked column replaces them", async () => {
  server.suggestion = savedLayout;
  const user = renderModal({ resume: { format: "trades", id: 11, kind: "portfolio", until: "2027-01-31T00:00:00.000Z" } });
  await screen.findByText(m["portfolio-import-column-mapping-title"]);
  assert.match(picker("portfolio-import-column-currency").textContent ?? "", /USD/);

  await user.click(picker("portfolio-import-column-currency"));
  await user.click(await screen.findByRole("option", { name: "Paper" }));
  await save(user);

  await waitFor(() => assert.equal(server.mapped.length, 1));
  assert.deepEqual(server.mapped[0], {
    ...savedLayout,
    columnMapping: { ...savedLayout.columnMapping, currency: "Paper" },
    derivedValues: {},
    fixedValues: { transactionType: "SELL" },
  });
  assert.equal(server.suggestionRequests.length, 0);
});

test("a refused direction is asked for at once, and trying again does not send it back", async () => {
  server.suggestion = savedLayout;
  server.refusals = { "/column-mapping": 400 };
  const user = renderModal({ resume: { format: "trades", id: 11, kind: "portfolio", until: "2027-01-31T00:00:00.000Z" } });
  await screen.findByText(m["portfolio-import-column-mapping-title"]);
  assert.equal(picker("portfolio-import-column-transaction-type").textContent, m["portfolio-import-column-use-fixed-sell"]);

  // The API refuses the remembered direction and takes it out of its suggestion.
  const click = save(user);
  server.suggestion = { ...savedLayout, fixedValues: { currency: "USD" }, transformations: {} };
  await click;

  const retry = await screen.findByRole("button", { name: m["portfolio-import-column-mapping-error-retry"] });
  await waitFor(() =>
    assert.equal(picker("portfolio-import-column-transaction-type").textContent, m["portfolio-import-column-not-mapped"]),
  );
  assert.match(picker("portfolio-import-column-currency").textContent ?? "", /USD/);

  // Nothing pressed yet: the notice names the field, and the keyboard is on it, which scrolls to it.
  const missing = m["portfolio-import-column-validation-transaction-type-or-direction"];
  const notice = retry.closest<HTMLElement>('[role="alert"]');
  assert.ok(notice);
  await within(notice).findByText(missing);
  assert.equal(screen.queryByText(m["portfolio-import-column-mapping-error-description"]), null);
  await keyboardOn(() => picker("portfolio-import-column-transaction-type"));

  server.refusals = {};
  await user.click(retry);
  await keyboardOn(() => picker("portfolio-import-column-transaction-type"));
  assert.equal(screen.getAllByText(missing).length, 1);
  assert.equal(server.mapped.length, 0);

  // Chosen with the keyboard alone, the control stays where it was and keeps the focus.
  await user.keyboard("{Enter}");
  await screen.findByRole("option", { name: m["portfolio-import-column-derive-from-signed-quantity"] });
  await user.keyboard("signed quantity{Enter}");
  await waitFor(() => assert.equal(screen.queryByRole("option"), null));
  await keyboardOn(() => picker("portfolio-import-column-transaction-type"));
  assert.equal(picker("portfolio-import-column-transaction-type").textContent, m["portfolio-import-column-derive-from-signed-quantity"]);
  assert.equal(screen.queryByText(missing), null);
  await user.click(retry);
  await waitFor(() => assert.equal(server.mapped.length, 1));
  assert.deepEqual(server.mapped[0], {
    ...savedLayout,
    derivedValues: { transactionType: "quantitySign" },
    fixedValues: { currency: "USD" },
    transformations: {},
  });
});

test("a mapping refused with no field missing moves the keyboard to the notice", async () => {
  server.suggestion = savedLayout;
  server.refusals = { "/column-mapping": 503 };
  const user = renderModal({ resume: { format: "trades", id: 11, kind: "portfolio", until: "2027-01-31T00:00:00.000Z" } });
  await screen.findByText(m["portfolio-import-column-mapping-title"]);

  await save(user);

  const notice = (await screen.findByText(m["portfolio-import-column-mapping-error-description"])).closest('[role="alert"]');
  await keyboardOn(() => notice);
});

test.each([
  ["a wide screen", true],
  ["a phone, where the picker is a drawer", false],
])("saving without a required field moves the keyboard to the first one: %s", async (_, matches) => {
  const media = vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
  onTestFinished(() => media.mockRestore());
  server.suggestion = { ...savedLayout, columnMapping: { ticker: "Paper", transactionDate: "Booked on", unitPrice: "Cost each" }, fixedValues: {}, transformations: {} };
  const user = renderModal({ resume: { format: "trades", id: 11, kind: "portfolio", until: "2027-01-31T00:00:00.000Z" } });
  await screen.findByText(m["portfolio-import-column-mapping-title"]);

  await save(user);

  await keyboardOn(() => picker("portfolio-import-column-quantity"));
});

test("a folded field that is unmapped keeps the keyboard where it goes", async () => {
  server.suggestion = { ...savedLayout, columnMapping: { ...savedLayout.columnMapping, currency: "Paper" }, fixedValues: { transactionType: "SELL" } };
  const user = renderModal({ resume: { format: "trades", id: 11, kind: "portfolio", until: "2027-01-31T00:00:00.000Z" } });
  await user.click(await screen.findByRole("button", { name: /more fields/i }));

  picker("portfolio-import-column-currency").focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("option", { name: m["portfolio-import-column-not-mapped"] });
  await user.keyboard("not mapped{Enter}");

  await waitFor(() => assert.equal(screen.queryByRole("option"), null));
  await keyboardOn(() => picker("portfolio-import-column-currency"));
  assert.equal(picker("portfolio-import-column-currency").textContent, m["portfolio-import-column-not-mapped"]);
});

test("a new try that AI could not answer says so and can be repeated", async () => {
  const unanswered = {
    importSessionId: 11,
    mappingSource: "none",
    status: "needs_column_mapping",
    warning: "unavailable",
  };
  server.suggestions = [
    { ...unanswered, aiNotUsedReason: "email_verification_required" },
    unanswered,
    unanswered,
  ];
  const user = await toColumnStep();
  await screen.findByTestId("email-verification-notice");
  const retry = () =>
    screen.getByRole("button", { name: messages.emailVerification.retryColumns });

  await user.click(retry());
  await screen.findByText(m["import-columns-match-failed"]);
  await user.click(retry());

  await waitFor(() =>
    assert.equal(server.posts.filter((url) => url === SUGGEST).length, 3),
  );
  assert.equal(server.uploads, 1);
});

test.each([undefined, "something_new"])(
  "without a reason it knows (%s) the general warning stands and no notice shows",
  async (aiNotUsedReason) => {
    server.suggestions = [
      {
        aiNotUsedReason,
        importSessionId: 11,
        mappingSource: "disabled",
        status: "needs_column_mapping",
        warning: "unavailable",
      },
    ];
    await toColumnStep();

    await screen.findByText(m["portfolio-import-column-warning-title"]);
    assert.equal(screen.queryByTestId("email-verification-notice"), null);
    assert.equal(screen.queryByTestId("ai-allowance-notice"), null);
  },
);

const source = { kind: "portfolio", format: "broker_csv" };
const events = () => server.track.mock.calls.map(([event]) => event);
const failures = () =>
  server.track.mock.calls.filter(([event]) => event === "import_failed");

test.each([
  ["/import-sessions", 403, { step: "upload", phase: "presign", reason: "access_denied" }],
  ["upload", 403, { step: "upload", phase: "file_put", reason: "storage" }],
  ["/parse", 409, { step: "read", phase: "import_start", reason: "conflict" }],
])("a refused %s is one failed import at its own step", async (path, status, stop) => {
  server.refusals = { [path]: status };
  await analyze();

  await waitFor(() =>
    assert.deepEqual(server.track.mock.calls, [
      ["import_started", source],
      ["import_failed", { ...source, ...stop }],
    ]),
  );
});

test.each([
  [{ status: "failed", summary: { failureClass: "too_many_rows" } }, "too_many_rows"],
  [{ status: "failed", summary: { failureReason: "private.csv" } }, "unknown"],
  [{ status: "expired" }, "session_expired"],
])("a file that ends as %j was never mapped", async (outcome, reason) => {
  server.skipMapping = true;
  server.outcome = outcome;
  await analyze();

  await waitFor(() =>
    assert.deepEqual(failures(), [
      ["import_failed", { ...source, step: "read", reason }],
    ]),
  );
  assert.deepEqual(events(), ["import_started", "import_failed"]);
});

test("trying the same file again is the same import, told once", async () => {
  server.refusals = { "/import-sessions": 503 };
  const user = await analyze();
  const retry = () =>
    screen.findByRole("button", {
      name: m["portfolio-import-upload-error-retry"],
    });
  await user.click(await retry());
  await waitFor(() => assert.equal(server.attempts, 2));
  await retry();
  assert.deepEqual(server.track.mock.calls, [
    ["import_started", source],
    [
      "import_failed",
      { ...source, step: "upload", phase: "presign", reason: "server_error" },
    ],
  ]);
});

test("a poll that fails while the file is read is no failure: the person sees none of it", async () => {
  server.skipMapping = true;
  server.outcome = { status: "parsing" };
  await analyze();
  const read = () =>
    client
      .getQueryCache()
      .getAll()
      .find((query) => query.queryKey.some((part) => part === 11));
  await waitFor(() => assert.ok(read()?.state.data));

  server.previewRefusal = 503;
  await act(async () => {
    await read()!.fetch().catch(() => undefined);
    // Query tells its observers in a later task: let the dialog render the error.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.equal(read()?.state.status, "error");
  server.previewRefusal = undefined;
  server.outcome = {
    status: "ready_to_import",
    summary: { canConfirm: true, readyRows: 1 },
  };
  await act(() => read()!.fetch().then(() => undefined));
  await waitFor(() =>
    assert.deepEqual(events(), ["import_started", "import_mapped"]),
  );
});

test("an import whose preview never loads is one failed read", async () => {
  server.previewRefusal = 503;
  const user = await analyze();
  await waitFor(() =>
    assert.deepEqual(failures(), [
      ["import_failed", { ...source, step: "read", reason: "server_error" }],
    ]),
  );
  server.previewRefusal = undefined;
  await user.click(await screen.findByRole("button", { name: "Check preview again" }));
  await screen.findByText(m["portfolio-import-column-mapping-title"]);
  assert.equal(server.uploads, 1);
  assert.equal(server.posts.filter((post) => post.endsWith("/parse")).length, 1);
});

test("a refused parse can be retried on the uploaded file", async () => {
  server.refusals = { "/parse": 503 };
  const user = await analyze();
  const retry = await screen.findByRole("button", { name: m["portfolio-import-parse-error-retry"] });
  server.refusals = {};
  await user.click(retry);
  await screen.findByText(m["portfolio-import-column-mapping-title"]);
  assert.equal(server.uploads, 1);
});

test("a selected file starts once and cancelling a pending read ends it without a failure", async () => {
  server.skipMapping = true;
  server.outcome = { status: "parsing" };
  const user = await analyze();
  await user.click(await screen.findByRole("button", { name: m.cancel }));
  await screen.findByRole("button", { name: m["portfolio-import-upload-analyze"] });
  assert.deepEqual(server.track.mock.calls, [["import_started", source], ["import_cancelled", source]]);
  assert.ok(!server.posts.includes(SUGGEST));
});

test("a slow preview pauses until the person checks the existing session again", async () => {
  let timeout: (() => void) | undefined;
  const original = globalThis.setTimeout;
  const timer = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms: number, ...args: unknown[]) => {
    if (ms === 120_000) timeout = fn;
    return original(fn, ms, ...args);
  }) as typeof setTimeout);
  try {
    server.skipMapping = true;
    server.outcome = { status: "parsing" };
    const user = await analyze();
    await waitFor(() => assert.ok(timeout));
    act(() => timeout!());
    assert.deepEqual(failures(), [["import_failed", { ...source, step: "read", reason: "timeout" }]]);
    server.skipMapping = false;
    await user.click(await screen.findByRole("button", { name: m["portfolio-import-recheck"] }));
    await screen.findByText(m["portfolio-import-column-mapping-title"]);
    assert.equal(server.uploads, 1);
  } finally {
    timer.mockRestore();
  }
});

test("only an explicit AI request sends consent and retrying the first mapping advances to a single commit", async () => {
  const columnMapping = {
    currency: "Money", quantity: "Units", transactionDate: "Booked on",
    ticker: "Paper", transactionType: "Side", unitPrice: "Cost each",
  };
  const columns = Object.values(columnMapping);
  server.suggestions = [{ columns }, { columns, columnMapping: { columnMapping } }];
  server.outcome = { status: "ready_to_import", summary: { canConfirm: true, readyRows: 1 } };
  const user = await analyze(new File([columns.join(","), "\nEUR,2,2026-01-02,XYZ,BUY,4"], "synthetic.csv"));
  const ask = await screen.findByRole("button", { name: m["portfolio-import-ai-action"] });
  assert.deepEqual(server.suggestionRequests, [{}]);
  await user.click(ask);
  await screen.findByRole("button", { name: /more fields/i });
  assert.deepEqual(server.suggestionRequests, [{}, { allowAi: true }]);
  server.refusals = { "/column-mapping": 503 };
  await user.click(screen.getByRole("button", { name: m["portfolio-import-column-mapping-save"] }));
  const retry = await screen.findByRole("button", { name: m["portfolio-import-column-mapping-error-retry"] });
  server.refusals = {};
  server.previewRefusal = 503;
  await user.click(retry);
  const check = await screen.findByRole("button", { name: m["portfolio-import-recheck"] });
  server.previewRefusal = undefined;
  await user.click(check);
  assert.equal(server.posts.filter((post) => post.endsWith("/column-mapping")).length, 1);
  const commit = await screen.findByRole("button", { name: m["portfolio-import-confirm-action"] });
  assert.equal(server.posts.filter((post) => post.endsWith("/confirm")).length, 0);
  await user.dblClick(commit);
  await screen.findByText(m["portfolio-import-terminal-success"]);
  assert.equal(server.posts.filter((post) => post.endsWith("/confirm")).length, 1);
  assert.equal(server.uploads, 1);
  assert.deepEqual(events().filter((event) => event.startsWith("import_")), ["import_started", "import_failed", "import_failed", "import_mapped", "import_reviewed"]);
});

test("a file read by its own layout is mapped once it is read", async () => {
  server.skipMapping = true;
  server.outcome = {
    status: "ready_to_import",
    summary: { canConfirm: true, readyRows: 1 },
  };
  await analyze();
  await waitFor(() =>
    assert.deepEqual(events(), ["import_started", "import_mapped"]),
  );
});

test("columns left to the person are neither mapped nor a failure", async () => {
  server.suggestions = [
    { importSessionId: 11, mappingSource: "none", status: "needs_column_mapping" },
  ];
  await toColumnStep();
  await screen.findByText(messages.importRecovery.tradesGuide);
  assert.deepEqual(events(), ["import_started", "in_app_nudge_interacted"]);
});

test("a refused suggestion is one failure at the columns, not one per try", async () => {
  server.refusals = { "/suggest": 503 };
  const user = await analyze();
  const retry = await screen.findByRole("button", {
    name: m["try-again"],
  });
  await user.click(retry);
  await screen.findByRole("button", {
    name: m["try-again"],
  });

  assert.deepEqual(failures(), [
    ["import_failed", { ...source, step: "mapping", reason: "server_error" }],
  ]);
});

test("a refused file starts no request and says why", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioTransactionImportModal
          defaultPortfolioId="7"
          isOpen
          setOpen={() => {}}
          trigger={null}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  await userEvent
    .setup({ applyAccept: false })
    .upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["x"], "private.zip"),
    );

  await waitFor(() =>
    assert.deepEqual(server.track.mock.calls, [
      ["import_started", source],
      ["import_failed", { ...source, step: "upload", reason: "unsupported_file" }],
      ["in_app_nudge_interacted", { action: "shown", nudge: "import_guidance" }],
    ]),
  );
  assert.ok(screen.getByText(m["portfolio-import-unsupported"]));
  assert.deepEqual(server.posts, []);
});
