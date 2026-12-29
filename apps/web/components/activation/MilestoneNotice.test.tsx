// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Goal, GoalStatus, GoalType } from "@/lib/api/goals/types";
import { rememberFirstBudget } from "@/lib/budget/first-budget";

import messages from "../../messages/en/common.json";
import { FirstBudgetNotice, GoalReachedNotice } from "./MilestoneNotice";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/track", () => ({ track }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "member" }),
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  track.mockReset();
});

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    {children}
  </NextIntlClientProvider>
);

test("only the creator's matching view consumes a first-budget confirmation, once", () => {
  rememberFirstBudget("other", 2);
  render(<FirstBudgetNotice budgetKeys={[2]} />, { wrapper }).unmount();
  rememberFirstBudget("member", 3);
  render(<FirstBudgetNotice budgetKeys={[2]} />, { wrapper }).unmount();
  assert.equal(track.mock.calls.length, 0);
  const view = render(<FirstBudgetNotice budgetKeys={[2, 3]} />, { wrapper });
  assert.equal(
    screen.getByRole("status").textContent,
    messages.milestones.first_budget,
  );
  view.unmount();
  render(<FirstBudgetNotice budgetKeys={[3]} />, { wrapper });
  assert.equal(screen.queryByRole("status"), null);
  assert.deepEqual(track.mock.calls, [
    ["in_app_nudge_interacted", { action: "shown", nudge: "first_budget" }],
  ]);
});

test.each(["save_up", "debt_paydown"] as GoalType[])(
  "uses the actual %s percentage and stops when archived or retargeted",
  (type) => {
    function notice(progressPercentage: number, status: GoalStatus = "active") {
      const goal: Goal = {
        goalKey: 3,
        name: "Target",
        status,
        targetAmount: 10,
        type,
        summary: {
          assignedThisMonth: 0,
          availableAmount: 0,
          fundedHistorically: 0,
          monthlyShortfall: null,
          progressPercentage,
          remainingToTarget: 0,
          requiredMonthlyContribution: null,
          spentAmount: 0,
          status: "funded",
        },
      };
      return <GoalReachedNotice goal={goal} />;
    }
    const view = render(notice(99.99), { wrapper });
    assert.equal(screen.queryByRole("status"), null);
    view.rerender(notice(100));
    view.rerender(notice(101));
    assert.equal(
      screen.getByRole("status").textContent,
      messages.milestones.goal_reached,
    );
    view.rerender(notice(90));
    assert.equal(screen.queryByRole("status"), null);
    view.rerender(notice(100, "archived"));
    assert.equal(screen.queryByRole("status"), null);
    assert.deepEqual(track.mock.calls, [
      ["in_app_nudge_interacted", { action: "shown", nudge: "goal_reached" }],
    ]);
  },
);
