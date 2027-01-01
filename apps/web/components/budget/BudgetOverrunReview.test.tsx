// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BudgetMoveRequest } from "@wondermoney/shared/budget-recurrence";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { parseTransactionReportScope } from "@/lib/account/transaction-report-scope";
import type { GetBudgetTemplateByYearAndMonthResponse } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import type { BudgetRow } from "@/lib/budget/rows";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
} from "@/lib/utils/budget";

import messages from "../../messages/en/budget.json";
import common from "../../messages/en/common.json";
import { BudgetCategoryActionsMenu } from "./BudgetCategoryActionsMenu";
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
  read: vi.fn(),
  track: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({
  default: { get: state.read, post: state.move },
}));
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

function setup({ adjustment = 0, menu = false } = {}) {
  const client = new QueryClient();
  const data = fixture();
  data.budget.categories[1]!.category_adjustment = adjustment;
  let enabled = true;
  const page = () => {
    const rows = convertBudgetTemplatesIntoRows(data.budget.categories);
    return (
      <QueryClientProvider client={client}>
        <NextIntlClientProvider
          locale="en"
          messages={{ ...common, ...messages }}
        >
          <BudgetMoveProvider
            enabled={enabled}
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
            {menu && (
              <BudgetCategoryActionsMenu
                trigger={<button type="button">{common.actions}</button>}
                budgetKey={7}
                year={2027}
                month={1}
                category={
                  rows[0]!.subRows.find((row) => row.key === 11) as BudgetRow
                }
                currency="EUR"
                onDelete={() => {}}
              />
            )}
          </BudgetMoveProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  };
  const view = render(page());
  return {
    client,
    data,
    refresh: () => view.rerender(page()),
    enable: (next: boolean) => {
      enabled = next;
      view.rerender(page());
    },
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
  for (const request of [state.move, state.read, state.refresh])
    request.mockReset();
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
    adjustment: undefined,
    amount: 345,
    recurrency: undefined,
    removeAdjustments: undefined,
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

test("previews the gap to the income with what the month counts for goals", async () => {
  const { user, data, refresh } = setup();
  data.budget.goalContributions = {
    amount: 40,
    unconvertedCurrencies: [],
    unconvertedGoals: 0,
  };
  refresh();
  await user.click(review());
  const amount = screen.getByRole("textbox", { name: common.amount });
  await user.clear(amount);
  await user.type(amount, "345");

  // 305 of income less 315 planned less 40 for goals.
  assert.match(screen.getByRole("status").textContent!, /315\.00.*50\.00/);
});

test("the review counts an adjustment, saved or being typed, in what is available and left", async () => {
  const { user } = setup({ adjustment: 2 });
  assert.match(document.body.textContent!, /€3.00 over/);
  assert.match(document.body.textContent!, /Available this month €122.00/);
  assert.match(document.body.textContent!, /\+€2.00 adjustment/);
  await user.click(review());
  const field = screen.getByRole("textbox", { name: messages.budgetAdjustment.label });
  await user.clear(field);
  await user.type(field, "7");
  // 100 planned + 20 carried + 7 − 125 spent. The total planned stays.
  assert.match(screen.getByRole("status").textContent!, /125.00.*2.00.*300.00/);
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
  assert.deepEqual(state.move.mock.calls.map((call) => call.slice(0, 2)), [
    [
      `/v1/budget/${data.budget.budgetKey}/2027/1/move`,
      {
        amount: 4,
        currencyCode: "EUR",
        periodStartDay: 25,
        source: { adjustment: 0, categoryKey: 12, planned: 35, rolledOver: 0, spent: 20 },
        target: { adjustment: 0, categoryKey: 11, planned: 100, rolledOver: 20, spent: 125 },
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

const { budgetMove } = messages;
const moveAmount = () =>
  screen.queryByLabelText<HTMLInputElement>(budgetMove.amount);
const moveSource = () => screen.getByRole("combobox");
const submitMove = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: budgetMove.submit });
const conflict = { response: { status: 409, data: { code: "conflict" } } };

/** Groceries is 5 over, Lunch has 600 left and both are monthly. */
function overspend({ data, refresh }: ReturnType<typeof setup>) {
  const [, target, source] = data.budget.categories;
  Object.assign(target!, {
    category_recurrency: "MONTHLY",
    category_budgeted_amount: 100,
  });
  source!.category_recurrency = "MONTHLY";
  refresh();
  return { target: target!, source: source! };
}

async function openMove(options?: Parameters<typeof setup>[0]) {
  const page = setup(options);
  const lines = overspend(page);
  await page.user.click(screen.getByRole("button", { name: budgetMove.title }));
  return { ...page, ...lines };
}

test("a refresh that drops the source keeps the form open and waits for another choice", async () => {
  const { data, user, refresh, source } = await openMove();
  await user.clear(moveAmount()!);
  await user.type(moveAmount()!, "4");
  data.budget.categories.push({
    ...source,
    category_key: 13,
    child_category_name: "Travel",
  });
  source.category_amount = 600;
  refresh();
  assert.equal(screen.getByRole("alert").textContent, budgetMove.stale);
  assert.equal(moveSource().textContent, budgetMove.choose);
  assert.equal(moveAmount(), null);
  assert.equal(submitMove().disabled, true);
  assert.equal(state.move.mock.calls.length, 0);

  await user.click(moveSource());
  await user.click(await screen.findByRole("option", { name: /Travel/ }));
  // The draft belonged to the other source.
  assert.equal(moveAmount()!.value, "5");
  await user.click(submitMove());
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(state.move.mock.calls[0]?.[1].source.categoryKey, 13);
});

test("a conflict whose refresh drops the source says so, and that nothing moved once no source is left", async () => {
  const { data, user, refresh, source } = await openMove();
  state.move.mockRejectedValueOnce(conflict);
  await user.click(submitMove());
  await screen.findByText(budgetMove.stale);
  data.budget.categories.push({
    ...source,
    category_key: 13,
    child_category_name: "Travel",
  });
  source.category_amount = 600;
  refresh();
  assert.ok(screen.getByText(budgetMove.stale));
  assert.equal(moveSource().textContent, budgetMove.choose);

  data.budget.categories.pop();
  refresh();
  assert.ok(screen.getByRole("dialog"));
  assert.equal(screen.getByRole("alert").textContent, budgetMove.gone);
  assert.equal(screen.queryByRole("combobox"), null);
  assert.equal(state.move.mock.calls.length, 1);
});

test("a failed move shows at once, keeps the typed amount and never claims that nothing moved", async () => {
  const { client, user, refresh, target } = await openMove();
  await user.clear(moveAmount()!);
  await user.type(moveAmount()!, "4");
  // The server is down, so the refresh after the move never ends either.
  vi.spyOn(client, "invalidateQueries").mockReturnValue(new Promise(() => {}));
  state.move.mockRejectedValueOnce(new Error("network"));
  await user.click(submitMove());
  await screen.findByText(budgetMove.failed);
  assert.equal(moveAmount()!.value, "4");
  assert.equal(submitMove().disabled, false);

  // The answer was lost, but the move had been saved.
  target.category_budgeted_amount = 105;
  refresh();
  assert.equal(screen.getByRole("alert").textContent, budgetMove.failed);
});

const networkError = () => new Error("Network Error");

/**
 * The form with €4 typed, over an API that keeps the plans: it refuses a move that names other
 * figures than the stored ones, and answers a read with them. `refreshPage` is the page reading
 * them too.
 */
async function openMoveOnServer() {
  const page = await openMove();
  const { data, user, refresh } = page;
  const plans = { groceries: 100, lunch: 600 };
  const stored = () => {
    const month = structuredClone(data);
    month.budget.categories[1]!.category_budgeted_amount = plans.groceries;
    month.budget.categories[2]!.category_budgeted_amount = plans.lunch;
    return month;
  };
  const save = async (
    _url: string,
    { amount, source, target }: BudgetMoveRequest,
  ) => {
    if (source.planned !== plans.lunch || target.planned !== plans.groceries)
      throw conflict;
    plans.lunch -= amount;
    plans.groceries += amount;
  };
  state.move.mockImplementation(save);
  state.read.mockImplementation(async () => ({ data: stored() }));
  const type = async (amount: string) => {
    await user.clear(moveAmount()!);
    await user.type(moveAmount()!, amount);
  };
  await type("4");
  return {
    ...page,
    plans,
    /** The next move is saved, and its answer never arrives. */
    loseAnswer: () =>
      state.move.mockImplementationOnce(
        async (...request: Parameters<typeof save>) => {
          await save(...request);
          throw networkError();
        },
      ),
    type,
    refreshPage: () => {
      data.budget = stored().budget;
      refresh();
    },
  };
}

test("a move keeps the amount typed before access changed and offers no new move", async () => {
  const { user, enable } = await openMoveOnServer();
  state.role = "viewer";
  enable(false);
  assert.equal(moveAmount()?.value, "4");
  await user.keyboard("{Escape}");
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(screen.queryByRole("button", { name: budgetMove.title }), null);
  assert.equal(state.move.mock.calls.length, 0);
});

test("a move that was saved without an answer closes the form and is not sent again", async () => {
  const { loseAnswer, plans, user } = await openMoveOnServer();
  loseAnswer();
  await user.click(submitMove());
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.deepEqual(plans, { groceries: 104, lunch: 596 });
  assert.deepEqual(state.read.mock.calls, [["/v1/budget/7/2027/1"]]);
  assert.equal(state.refresh.mock.calls.length, 1);
});

test("a move that never arrived says that nothing moved, and can be sent again", async () => {
  const { plans, user } = await openMoveOnServer();
  state.move.mockRejectedValueOnce(networkError());
  await user.click(submitMove());
  await screen.findByText(budgetMove.notMoved);
  assert.equal(moveAmount()!.value, "4");
  assert.deepEqual(plans, { groceries: 100, lunch: 600 });

  await user.click(submitMove());
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.deepEqual(plans, { groceries: 104, lunch: 596 });
  // The same request with the same key, should the first one arrive after all.
  const [first, second] = state.move.mock.calls;
  assert.ok(first![2].headers["Idempotency-Key"]);
  assert.deepEqual(second, first);
});

test("while the month can't be read, a lost move is not sent again", async () => {
  const { loseAnswer, plans, refreshPage, user } = await openMoveOnServer();
  loseAnswer();
  state.read.mockRejectedValueOnce(networkError());
  state.read.mockRejectedValueOnce(networkError());
  await user.click(submitMove());
  await screen.findByText(budgetMove.failed);
  // The page has the new plans, so the API would accept the same move again.
  refreshPage();
  await user.click(submitMove());
  await waitFor(() => assert.equal(state.read.mock.calls.length, 2));
  await screen.findByText(budgetMove.failed);
  assert.equal(state.move.mock.calls.length, 1);

  await user.click(submitMove());
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(state.move.mock.calls.length, 1);
  assert.deepEqual(plans, { groceries: 104, lunch: 596 });
});

test.each([
  ["the same amount closes the form", "4"],
  ["another amount asks to check the figures", "3"],
])(
  "a lost move that arrives after the month was read is not followed by a second: %s",
  async (_name, amount) => {
    const { plans, refreshPage, type, user } = await openMoveOnServer();
    state.move.mockRejectedValueOnce(networkError());
    await user.click(submitMove());
    await screen.findByText(budgetMove.notMoved);

    Object.assign(plans, { groceries: 104, lunch: 596 });
    refreshPage();
    // "Nothing was moved" is no longer true.
    assert.equal(screen.getByRole("alert").textContent, budgetMove.failed);
    await type(amount);
    await user.click(submitMove());
    if (amount === "4") {
      await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    } else {
      await screen.findByText(budgetMove.stale);
      // What is still over, in place of the amount typed for the old figures.
      assert.equal(moveAmount()!.value, "1");
    }
    assert.equal(state.move.mock.calls.length, 1);
    assert.deepEqual(plans, { groceries: 104, lunch: 596 });
  },
);

test("a lost move on a month someone else changed shows the new figures", async () => {
  const { plans, user } = await openMoveOnServer();
  state.move.mockImplementationOnce(async () => {
    plans.lunch = 500;
    throw networkError();
  });
  await user.click(submitMove());
  await screen.findByText(budgetMove.stale);
  assert.equal(moveAmount()!.value, "5");
  assert.equal(state.move.mock.calls.length, 1);
});

test("a refused move is an answer, so the month is not read to check it", async () => {
  const { plans, user } = await openMoveOnServer();
  plans.lunch = 500;
  await user.click(submitMove());
  await screen.findByText(budgetMove.stale);
  assert.equal(state.read.mock.calls.length, 0);
});

test("turning the move off leaves the page under it mounted", async () => {
  const page = setup({ menu: true });
  overspend(page);
  const trigger = screen.getByRole("button", { name: common.actions });
  trigger.focus();
  page.enable(false);
  assert.equal(document.activeElement, trigger);
  assert.equal(screen.queryByRole("button", { name: budgetMove.title }), null);
  page.enable(true);
  assert.equal(document.activeElement, trigger);
  assert.ok(screen.getByRole("button", { name: budgetMove.title }));
});

test("the category menu opens the move, except for viewers and with hidden amounts", async () => {
  const page = setup({ menu: true });
  const { user, refresh } = page;
  overspend(page);
  const openMenu = () =>
    user.click(screen.getByRole("button", { name: common.actions }));
  const entry = () =>
    screen.queryByRole("menuitem", { name: budgetMove.title });
  await openMenu();
  await user.click(entry()!);
  await waitFor(() => assert.equal(moveAmount()!.value, "5"));

  // Hiding the amounts takes the open form away too, and showing them does not bring it back.
  state.hidden = true;
  refresh();
  assert.equal(screen.queryByRole("dialog"), null);
  state.hidden = false;
  refresh();
  assert.equal(screen.queryByRole("dialog"), null);

  for (const change of [{ hidden: true }, { role: "viewer" }]) {
    Object.assign(state, { hidden: false, role: "member" }, change);
    refresh();
    assert.equal(
      screen.queryByRole("button", { name: budgetMove.title }),
      null,
    );
    await openMenu();
    assert.ok(screen.getByRole("menuitem", { name: common.edit }));
    assert.equal(entry(), null);
    await user.keyboard("{Escape}");
  }
});
