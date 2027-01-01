// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { Goal, GoalSummary } from "@/lib/api/goals/types";

import enMessages from "../../../../../messages/en/common.json";
import GoalDetailHeader from "./GoalDetailHeader";

vi.mock("@/components/ui/Link", () => ({ Link: () => null }));
afterEach(cleanup);

function show(
  status: GoalSummary["status"],
  goal: Partial<Goal> = {},
  summary: Partial<GoalSummary> = {},
) {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <GoalDetailHeader
        editable={false}
        goal={{
          currencyCode: "EUR",
          goalKey: 1,
          name: "Trip",
          status: "active",
          targetAmount: 1000,
          ...goal,
        }}
        summary={{
          assignedThisMonth: 0,
          availableAmount: 200,
          fundedHistorically: 200,
          monthlyShortfall: 50,
          progressPercentage: 20,
          remainingToTarget: 800,
          requiredMonthlyContribution: 50,
          spentAmount: 0,
          status,
          ...summary,
        }}
        onArchive={vi.fn()}
        onAssignMoney={vi.fn()}
        onEdit={vi.fn()}
        onMoveMoneyOut={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
}

test.each([
  ["behind", "Behind"],
  ["on_track", "On track"],
  ["funded", "Funded"],
] as const)("an active goal that is %s says so", (status, label) => {
  show(status);
  expect(screen.getByText(label)).toBeTruthy();
});

test("a paused goal shows its badge and no progress status", () => {
  show("behind", { status: "paused" });
  expect(screen.getByText("Paused")).toBeTruthy();
  expect(screen.queryByText("Behind")).toBeNull();
});

test("a goal with no target amount has no progress to judge", () => {
  show("funded", { targetAmount: 0 });
  expect(screen.queryByText("Funded")).toBeNull();
});

test("a debt that is never paid off says its payment is too low", () => {
  show(
    "behind",
    { type: "debt_paydown" },
    {
      debtProjection: {
        currentBalance: 1000,
        monthlyPayment: 15,
        months: null,
        originalBalance: 1000,
        paidOffAmount: 0,
        payoffDate: null,
        paysOff: false,
        progressPercentage: 0,
        totalInterest: 0,
      },
      monthlyShortfall: null,
    },
  );
  expect(screen.getByText("Payment too low")).toBeTruthy();
  expect(screen.queryByText("Behind")).toBeNull();
});
