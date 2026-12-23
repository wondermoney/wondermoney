// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioTransactionImportModal from "./PortfolioTransactionImportModal";

const server = vi.hoisted(() => ({
  suggestions: [] as Record<string, unknown>[],
  suggestion: undefined as unknown,
  posts: [] as string[],
  uploads: 0,
}));

const SUGGEST = "/v1/portfolio-import-sessions/11/column-mapping/suggest";

vi.mock("@/lib/api/api", () => ({
  default: {
    get: async (url: string) => {
      if (!url.includes("/portfolio-import-sessions/11"))
        return { data: { brokers: [], portfolios: [] } };
      return {
        data: {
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
          status: "needs_column_mapping",
          summary: {
            duplicateRows: 0,
            invalidRows: 0,
            needsAssetReviewRows: 0,
            readyRows: 0,
            skippedRows: 0,
            totalRows: 1,
          },
        },
      };
    },
    post: async (url: string) => {
      server.posts.push(url);
      if (url === SUGGEST) {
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
    server.uploads += 1;
    return { status: 200 };
  };
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: Object.assign(upload, { post: upload, put: upload }),
  };
});
vi.mock("@/lib/api/instance/useInstance", () => ({ useFeature: () => true }));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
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
  server.suggestion = undefined;
  server.suggestions = [];
  server.uploads = 0;
});
afterEach(cleanup);

const m = messages as unknown as Record<string, string>;

/** Picks a file and takes it to the column step. */
async function toColumnStep() {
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
  const user = userEvent.setup();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input, "no file input");
  await user.upload(
    input,
    new File(["Booked on,Paper,Units,Cost each\n"], "trades.csv", {
      type: "text/csv",
    }),
  );
  await user.click(
    screen.getByRole("button", { name: m["portfolio-import-upload-analyze"] }),
  );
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
  // A field that is set moves to the folded list.
  await user.click(await screen.findByRole("button", { name: /more fields/i }));

  const retry = () =>
    screen.getByRole("button", { name: messages.emailVerification.retryColumns });
  await user.click(retry());
  await screen.findByText(messages.emailVerification.notVerifiedYet);
  assert.match(picker("portfolio-import-column-quantity").textContent ?? "", /Cost each/);

  await user.click(retry());
  await waitFor(() =>
    assert.equal(screen.queryByTestId("email-verification-notice"), null),
  );
  await waitFor(() =>
    assert.match(
      picker("portfolio-import-column-transaction-date").textContent ?? "",
      /Booked on/,
    ),
  );
  assert.match(picker("portfolio-import-column-quantity").textContent ?? "", /Cost each/);
  assert.equal(server.uploads, 1);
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
