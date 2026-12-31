// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { parseTransactionReportScope } from "@/lib/account/transaction-report-scope";
import type { GetBudgetTemplateByYearAndMonthResponse } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
} from "@/lib/utils/budget";

import messages from "../../messages/en/budget.json";
import common from "../../messages/en/common.json";
import { BudgetMoveProvider } from "./BudgetMove";
import { BudgetOverrunReview } from "./BudgetOverrunReview";

const state = vi.hoisted(() => ({
  hidden: false,
  demo: false,
  role: "member",
  owner: 1,
  refresh: vi.fn(),
  save: vi.fn(),
  move: vi.fn(),
  track: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: { post: state.move } }));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("@/lib/privacy/usePrivacyMode", () => ({
  usePrivacyMode: () => ({ hidden: state.hidden }),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { demo: state.demo } }),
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
vi.mock("@/lib/api/budget/useEditBudgetCategory", () => ({
  default: () => ({ mutateAsync: state.save }),
}));
vi.mock("@/lib/api/budget/useBudgetSuggestions", () => ({
  default: () => ({}),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: state.refresh }),
  Link: ({ href, children, onClick }: React.ComponentProps<"a">) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));

const base = {
  category_icon: "",
  category_bg_color: "",
  category_text_color: "",
  category_is_system_category: false,
  child_category_icon: "",
  child_category_bg_color: "",
  child_category_text_color: "",
  category_amount: 125,
  category_budgeted_amount: 300,
  category_rolled_over: 20,
  category_rollover_enabled: true,
  parent_category_name: "Food",
  category_key: 10,
  child_category_name: null,
  category_recurrency: null,
};
const child = {
  ...base,
  child_category_name: "Groceries",
  category_key: 11,
  category_recurrency: "QUARTERLY",
};
const fixture = (): GetBudgetTemplateByYearAndMonthResponse => ({
  budget: {
    budgetKey: 7,
    name: "Budget",
    year: 2027,
    month: 1,
    currencyCode: "EUR",
    visibility: "personal",
    periodStartDay: 25,
    period: { firstDay: "2026-12-25", lastDay: "2027-01-24" },
    accounts: [4, 5].map((accountKey) => ({ accountKey, accountName: null })),
    categories: [
      base,
      { ...child },
      {
        ...child,
        category_key: 12,
        child_category_name: "Lunch",
        category_amount: 0,
        category_budgeted_amount: 600,
        category_rolled_over: 0,
      },
    ],
    incomes: [{ name: "Pay", amount: 305, recurrency: "MONTHLY" }],
  },
  hasPreviousMonth: true,
  hasNextMonth: true,
  rolloverComplete: true,
  completeness: {
    currencyCode: "EUR",
    isComplete: true,
    unconvertedTransactions: 0,
  },
});

function setup() {
  const client = new QueryClient();
  const data = fixture();
  const page = () => {
    const rows = convertBudgetTemplatesIntoRows(data.budget.categories);
    return (
      <QueryClientProvider client={client}>
        <NextIntlClientProvider
          locale="en"
          messages={{ ...common, ...messages }}
        >
          <BudgetMoveProvider
            enabled
            data={data}
            rows={rows}
            totalPlanned={
              calculatePlannedAndSpentValue(rows, "EUR").totalPlanned
            }
          >
            <BudgetOverrunReview
              data={data}
              rows={rows}
              totalPlanned={
                calculatePlannedAndSpentValue(rows, "EUR").totalPlanned
              }
            />
          </BudgetMoveProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  };
  const view = render(page());
  return {
    data,
    refresh: () => view.rerender(page()),
    user: userEvent.setup(),
  };
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-27T12:00Z"));
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.assign(state, {
    hidden: false,
    demo: false,
    role: "member",
    owner: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
const review = () =>
  screen.getByRole("button", { name: messages.budgetReview.review });

test("opens the actual quarterly amount, previews a month-only draft, cancels and clears on a resolved refresh", async () => {
  const { user, data, refresh } = setup();
  assert.match(document.body.textContent!, /€5.00 over/);
  assert.deepEqual(state.track.mock.calls, []);
  await user.click(review());
  const amount = () =>
    screen.getByRole<HTMLInputElement>("textbox", { name: common.amount });
  assert.equal(amount().value, "300");
  await user.clear(amount());
  await user.type(amount(), "345");
  const preview = screen.getByRole("status").textContent!;
  assert.match(preview, /125.00.*10.00.*315.00.*10.00/);
  await user.keyboard("{Escape}");
  assert.equal(state.save.mock.calls.length, 0);
  await user.click(review());
  assert.equal(amount().value, "300");
  await user.clear(amount());
  await user.type(amount(), "345");
  await user.click(screen.getByRole("button", { name: common.save }));
  await waitFor(() => assert.equal(state.refresh.mock.calls.length, 1));
  assert.deepEqual(state.save.mock.calls[0]?.[0], {
    budgetKey: 7,
    categoryKey: 11,
    year: 2027,
    month: 1,
    amount: 345,
    recurrency: undefined,
    rolloverEnabled: undefined,
    applyToFollowingMonths: false,
  });
  assert.deepEqual(state.track.mock.calls, [
    ["in_app_nudge_interacted", { nudge: "budget_overrun", action: "shown" }],
    ...Array(2).fill([
      "in_app_nudge_interacted",
      { nudge: "budget_overrun", action: "clicked", choice: "plan" },
    ]),
    [
      "in_app_nudge_interacted",
      { nudge: "budget_overrun", action: "completed" },
    ],
  ]);
  data.budget.categories[1]!.category_budgeted_amount = 345;
  refresh();
  assert.equal(document.body.textContent, "");
});

test("losing edit access closes the draft and keeps the ledger scoped to category, budget accounts and UTC days", async () => {
  const { user, refresh } = setup();
  await user.click(review());
  state.role = "viewer";
  refresh();
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(
    screen.queryByRole("button", { name: messages.budgetReview.review }),
    null,
  );
  const link = screen.getByRole<HTMLAnchorElement>("link", {
    name: messages.budgetReview.spending,
  });
  link.addEventListener("click", (event) => event.preventDefault());
  await user.click(link);
  assert.deepEqual(state.track.mock.calls.at(-1), [
    "in_app_nudge_interacted",
    { nudge: "budget_overrun", action: "clicked", choice: "transactions" },
  ]);
  const url = new URL(link.href);
  assert.equal(url.pathname, "/accounts/transactions");
  assert.deepEqual(
    parseTransactionReportScope(Object.fromEntries(url.searchParams)),
    {
      fromDate: "2026-12-25T00:00:00.000Z",
      toDate: "2027-01-24T23:59:59.999Z",
      timezone: "UTC",
      accountKeys: ["4", "5"],
      categoryKeys: ["11"],
      tagKeys: [],
      merchantKeys: [],
      statuses: [],
      direction: undefined,
      memberCurrency: undefined,
      excludeTransfers: true,
      excludeNonSpending: true,
    },
  );
  assert.equal(state.save.mock.calls.length, 0);
});

test("hides private, stale and incomplete figures and keeps dismissal local to one budget month and household", async () => {
  const { user, data, refresh } = setup();
  await user.click(
    screen.getByRole("button", { name: messages.budgetReview.dismiss }),
  );
  assert.equal(document.body.textContent, "");
  assert.equal(localStorage.length, 1);
  assert.match(localStorage.getItem(localStorage.key(0)!)!, /^\d+$/);
  state.owner = 2;
  refresh();
  assert.ok(review());
  state.owner = 1;
  refresh();
  assert.equal(document.body.textContent, "");
  data.budget.budgetKey++;
  refresh();
  assert.ok(review());
  for (const change of [
    { hidden: true },
    { demo: true },
    { role: "unknown" },
  ]) {
    Object.assign(
      state,
      { hidden: false, demo: false, role: "member" },
      change,
    );
    refresh();
    assert.equal(document.body.textContent, "");
  }
  state.role = "member";
  data.rolloverComplete = false;
  refresh();
  assert.equal(document.body.textContent, "");
  data.rolloverComplete = true;
  data.completeness!.isComplete = false;
  refresh();
  assert.equal(document.body.textContent, "");
  data.completeness!.isComplete = true;
  vi.setSystemTime(new Date("2027-01-25T00:00Z"));
  refresh();
  assert.equal(document.body.textContent, "");
});

test("observes a foreground impression once and ignores callbacks after dismissal", async () => {
  let intersect!: (ratio: number) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: unknown[]) => void) {
        intersect = (ratio) =>
          callback([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const { user, refresh } = setup();
  intersect(0);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  intersect(1);
  assert.equal(state.track.mock.calls.length, 0);
  hidden.mockRestore();
  document.dispatchEvent(new Event("visibilitychange"));
  refresh();
  intersect(1);
  await user.click(
    screen.getByRole("button", { name: messages.budgetReview.dismiss }),
  );
  intersect(1);
  assert.deepEqual(
    state.track.mock.calls.map(([, p]) => p.action),
    ["shown", "dismissed"],
  );
});

test("unchanged, rejected and late saves after a household switch cannot complete", async () => {
  const { user, refresh } = setup();
  const save = () =>
    user.click(screen.getByRole("button", { name: common.save }));
  await user.click(review());
  await save();
  assert.equal(state.save.mock.calls.length, 0);
  await user.click(review());
  const amount = screen.getByRole("textbox", { name: common.amount });
  await user.clear(amount);
  await user.type(amount, "360");
  state.save.mockRejectedValueOnce(new Error("failed"));
  await save();
  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  let finish!: () => void;
  state.save.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await save();
  await waitFor(() => assert.equal(state.save.mock.calls.length, 2));
  state.owner++;
  refresh();
  finish();
  await waitFor(() => assert.equal(state.refresh.mock.calls.length, 1));
  assert.deepEqual(
    state.track.mock.calls.map(([, p]) => p.action),
    ["shown", "clicked", "clicked"],
  );
});

test("moves a monthly plan in one request, with a stale snapshot requiring another confirmation", async () => {
  const { data, user, refresh } = setup();
  const target = data.budget.categories[1]!;
  const source = data.budget.categories[2]!;
  assert.equal(screen.queryByText(messages.budgetMove.title), null);
  Object.assign(target, {
    category_recurrency: "MONTHLY",
    category_budgeted_amount: 100,
  });
  Object.assign(source, {
    category_recurrency: "MONTHLY",
    category_budgeted_amount: 35,
    category_amount: 20,
  });
  refresh();
  await user.click(
    screen.getByRole("button", { name: messages.budgetMove.title }),
  );
  const amount = () =>
    screen.getByLabelText(messages.budgetMove.amount) as HTMLInputElement;
  assert.equal(amount().value, "5");
  assert.ok(screen.getByText("€30.00"));
  assert.ok(screen.getByText("€10.00"));
  const submit = () =>
    screen.getByRole("button", {
      name: messages.budgetMove.submit,
    }) as HTMLButtonElement;
  await user.clear(amount());
  await user.type(amount(), "16");
  assert.equal(submit().disabled, true);
  await user.clear(amount());
  await user.type(amount(), "4");
  state.move.mockRejectedValueOnce({
    response: { status: 409, data: { code: "conflict" } },
  });
  await user.click(submit());
  await screen.findByText(messages.budgetMove.stale);
  assert.deepEqual(state.move.mock.calls, [
    [
      `/v1/budget/${data.budget.budgetKey}/2027/1/move`,
      {
        amount: 4,
        currencyCode: "EUR",
        periodStartDay: 25,
        source: { categoryKey: 12, planned: 35, rolledOver: 0, spent: 20 },
        target: { categoryKey: 11, planned: 100, rolledOver: 20, spent: 125 },
      },
    ],
  ]);
  source.category_amount = 33;
  refresh();
  assert.equal(amount().value, "2");
  await user.click(submit());
  await waitFor(() =>
    assert.equal(screen.queryByLabelText(messages.budgetMove.amount), null),
  );
  assert.equal(state.move.mock.calls.length, 2);
  target.category_budgeted_amount = 105;
  refresh();
  assert.equal(screen.queryByText(messages.budgetReview.review), null);
});

test("a refresh cannot switch the source of a draft to another category", async () => {
  const { data, user, refresh } = setup();
  const [, target, source] = data.budget.categories;
  Object.assign(target!, {
    category_recurrency: "MONTHLY",
    category_budgeted_amount: 100,
  });
  source!.category_recurrency = "MONTHLY";
  refresh();
  await user.click(
    screen.getByRole("button", { name: messages.budgetMove.title }),
  );
  const amount = screen.getByLabelText(messages.budgetMove.amount);
  await user.clear(amount);
  await user.type(amount, "4");
  data.budget.categories.push({
    ...source!,
    category_key: 13,
    child_category_name: "Travel",
  });
  source!.category_amount = 600;
  refresh();
  assert.ok(!screen.queryByLabelText(messages.budgetMove.amount));
  assert.equal(state.move.mock.calls.length, 0);
});
