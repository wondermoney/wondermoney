// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, test, vi } from "vitest";

import { parseTransactionReportScope } from "@/lib/account/transaction-report-scope";

import common from "../../messages/en/common.json";
import transactions from "../../messages/en/transactions.json";
import { FirstSpendingInsight } from "./FirstSpendingInsight";

const state = vi.hoisted(() => ({
  get: vi.fn(),
  track: vi.fn(),
  hidden: false,
  owner: 1,
  role: "member",
}));
vi.mock("@/lib/api/api", () => ({ default: { get: state.get } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { demo: false } }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    data: {
      viewerAppuserKey: 3,
      members: [
        { appuserKey: state.owner, role: "owner" },
        { appuserKey: 3, role: state.role },
      ],
    },
  }),
}));
vi.mock("@/lib/privacy/usePrivacyMode", () => ({
  usePrivacyMode: () => ({ hidden: state.hidden }),
}));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, onClick }: ComponentProps<"a">) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  state.get.mockReset();
  state.track.mockReset();
  Object.assign(state, { hidden: false, owner: 1, role: "member" });
});

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const content = () => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...common, ...transactions }}
      >
        <FirstSpendingInsight writable />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(content());
  return { refresh: () => view.rerender(content()), client };
}

const completeness = {
  currencyCode: "EUR",
  isComplete: true,
  unconvertedTransactions: 0,
};
const cashflow = [{ date: "2025-03-01T00:00:00.000Z", expenses: 12 }];
const top = {
  name: "Books",
  isSystemCategory: false,
  categoryKey: 8,
  amount: 10,
};
const missing = { categoryKey: -1, amount: 2 };

test("the first spending month leads into its exact missing expenses. Dismissal is personal", async () => {
  state.get.mockImplementation(async (path: string) => ({
    data: path.includes("cashflow")
      ? { cashflow, completeness }
      : {
          categorySpending: [top, missing],
          totalSpending: 12,
          completeness,
        },
  }));
  state.hidden = true;
  const { refresh } = mount();
  assert.equal(state.get.mock.calls.length, 0);
  state.hidden = false;
  refresh();
  await screen.findByText("Books");
  screen.getByText(/March 2025/);
  const review = screen.getByRole("link", {
    name: "Review uncategorized spending",
  });
  const params = new URL(review.getAttribute("href")!, "https://app.example")
    .searchParams;
  const scope = parseTransactionReportScope(Object.fromEntries(params));
  assert.deepEqual(scope?.categoryKeys, ["__uncategorized__"]);
  assert.equal(scope?.direction, "out");
  assert.ok(scope?.excludeNonSpending && scope.excludeTransfers);
  assert.equal(scope.fromDate, new Date(2025, 2, 1).toISOString());
  assert.equal(
    scope.toDate,
    new Date(2025, 2, 31, 23, 59, 59, 999).toISOString(),
  );
  await userEvent.click(review);
  await userEvent.click(
    screen.getByRole("button", { name: "Dismiss spending insight" }),
  );
  assert.deepEqual(
    state.track.mock.calls,
    ["shown", "clicked", "dismissed"].map((action) => [
      "in_app_nudge_interacted",
      { action, nudge: "first_spending" },
    ]),
  );
  assert.equal(screen.queryByText("Books"), null);
  state.owner = 2;
  state.role = "viewer";
  refresh();
  await screen.findByText("Books");
  assert.equal(screen.queryByRole("link"), null);
  state.owner = 1;
  refresh();
  assert.equal(screen.queryByText("Books"), null);
});

test("incomplete conversions suppress the prompt and its analytics", async () => {
  state.get.mockResolvedValue({
    data: { cashflow, completeness: { ...completeness, isComplete: false } },
  });
  const { client } = mount();
  await waitFor(() => assert.equal(client.isFetching(), 0));
  assert.equal(state.get.mock.calls.length, 1);
  assert.equal(screen.queryByText(/March 2025/), null);
  assert.equal(state.track.mock.calls.length, 0);
});
