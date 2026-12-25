// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Insight } from "@/lib/api/insights/useInsights";

import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import ptCategories from "../../messages/pt/categories.json";
import ptCommon from "../../messages/pt/common.json";
import ptHome from "../../messages/pt/home.json";
import { useInsightPrompt } from "./insight-prompt";
import { InsightsSection } from "./InsightsSection";

const state = vi.hoisted(() => ({
  aiHidden: false,
  assistantAvailable: true,
  query: {} as Record<string, unknown>,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: unknown }) => (
    <a href={href} {...props}>
      {children as React.ReactNode}
    </a>
  ),
}));
vi.mock("@/lib/api/insights/useInsights", () => ({
  default: () => state.query,
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useFeature: () => state.assistantAvailable,
}));
vi.mock("@/lib/api/user-preferences/useAiHidden", () => ({
  default: () => state.aiHidden,
}));

const messages = { ...commonMessages, ...homeMessages };

const spending: Insight = {
  facts: {
    baselineAmount: "100",
    categoryKey: 9,
    categoryKeys: [10, 11],
    categoryName: "Food",
    currency: "EUR",
    currentAmount: "150",
    daysElapsed: 10,
    deviationPercent: "50.00",
    direction: "above",
    fromDate: "2026-11-01T00:00:00.000Z",
    toDate: "2026-11-10T12:00:00.000Z",
  },
  id: "spending-1",
  period: "2026-11",
  severity: "warning",
  type: "spending_vs_normal",
};

const budget: Insight = {
  facts: {
    amountBudgeted: "250",
    amountSpent: "100",
    budgetKey: 4,
    budgetName: "Plan",
    budgetTemplateCategoryKey: 2,
    categoryKey: 10,
    categoryName: "Groceries",
    currencyCode: "EUR",
    daysElapsed: 10,
    daysInMonth: 30,
    elapsedPercent: "33.33",
    overBy: "50",
    parentCategoryName: "Food",
    projectedAmount: "300",
  },
  id: "budget-1",
  period: "2026-11",
  severity: "critical",
  type: "budget_pace",
};

vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: undefined }),
}));

function renderSection() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <InsightsSection />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.aiHidden = false;
  state.assistantAvailable = true;
});

test("renders a spending card with its sentence and filtered transactions link", () => {
  state.query = {
    data: { insights: [spending] },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.ok(screen.getByRole("heading", { level: 3, name: "Food" }));
  assert.ok(screen.getByText("50% above its usual pace."));
  assert.ok(screen.getByRole("img", { name: "Worth a look" }));
  const link = screen.getByRole("link", { name: "Food" });
  assert.match(link.getAttribute("href") ?? "", /^\/accounts\/transactions\?/);
  assert.match(link.getAttribute("href") ?? "", /categoryKeys=10%2C11/);
  const params = new URL(link.getAttribute("href") ?? "", "https://app.example")
    .searchParams;
  // The insight is read on Lisbon's calendar, up to but not including its end, and counts every
  // row but an expired one.
  assert.equal(params.get("timezone"), "Europe/Lisbon");
  assert.equal(params.get("fromDate"), spending.facts.fromDate);
  assert.equal(
    Date.parse(params.get("toDate") ?? ""),
    Date.parse(spending.facts.toDate) - 1,
  );
  assert.equal(params.get("statuses"), null);
  // The figure is net of refunds, so the list keeps the money that came back.
  assert.doesNotMatch(link.getAttribute("href") ?? "", /direction=/);
});

test("renders a budget card with its warning and budget link", () => {
  state.query = { data: { insights: [budget] }, error: null, isPending: false };
  renderSection();

  assert.ok(screen.getByText("On course to overrun its budget."));
  assert.ok(screen.getByRole("img", { name: "Needs attention" }));
  assert.equal(
    screen.getByRole("link", { name: "Groceries" }).getAttribute("href"),
    "/budgets/4/2026/11",
  );
});

test("takes no room when nothing fires", () => {
  state.query = { data: { insights: [] }, error: null, isPending: false };
  const { container } = renderSection();

  assert.equal(container.textContent, "");
});

test("shows a retry when the request fails", () => {
  state.query = {
    data: undefined,
    error: new Error("boom"),
    isPending: false,
    refetch: vi.fn(),
  };
  renderSection();

  assert.ok(screen.getByRole("button", { name: /try again/i }));
});

test("offers the assistant on each card when the server has it", () => {
  state.query = {
    data: { insights: [spending, budget] },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.equal(
    screen.getAllByRole("button", { name: "Ask the assistant" }).length,
    2,
  );
});

test("hides the assistant link when the server has no assistant", () => {
  state.assistantAvailable = false;
  state.query = {
    data: { insights: [spending] },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.equal(
    screen.queryByRole("button", { name: "Ask the assistant" }),
    null,
  );
});

test("hides the assistant link when the person turned AI off", () => {
  state.aiHidden = true;
  state.query = {
    data: { insights: [spending] },
    error: null,
    isPending: false,
  };
  renderSection();

  assert.equal(
    screen.queryByRole("button", { name: "Ask the assistant" }),
    null,
  );
});

// "Food" is also a built-in category: the API says which of the two this is (#1916).
for (const [kind, isSystemCategory, shown] of [
  ["a person's own", false, "Food"],
  ["the built-in", true, "Alimentação"],
  ["an older server's", undefined, "Alimentação"],
] as const) {
  test(`names ${kind} category on both kinds of card and in the question`, () => {
    const facts = { categoryName: "Food", isSystemCategory };
    state.query = {
      data: {
        insights: [
          { ...spending, facts: { ...spending.facts, ...facts } },
          {
            ...budget,
            facts: {
              ...budget.facts,
              ...facts,
              parentCategoryName: "Food",
              parentIsSystemCategory: isSystemCategory,
            },
          },
        ],
      },
      error: null,
      isPending: false,
    };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <NextIntlClientProvider
        locale="pt"
        messages={{ ...ptCommon, ...ptCategories, ...ptHome } as never}
      >
        {children}
      </NextIntlClientProvider>
    );
    render(<InsightsSection />, { wrapper });
    assert.equal(screen.getAllByRole("heading", { name: shown }).length, 2);

    const question = renderHook(
      () => useInsightPrompt((state.query.data as { insights: Insight[] }).insights[1]!),
      { wrapper },
    ).result.current;
    assert.ok(question.includes(`${shown} / ${shown}`), question);
  });
}
