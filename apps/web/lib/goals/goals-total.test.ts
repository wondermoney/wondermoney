import assert from "node:assert/strict";

import { test } from "vitest";

import type { Goal, GoalSummary } from "@/lib/api/goals/types";

import { goalsTotal } from "./goals-total";

const goal = (
  overrides: Partial<Goal> = {},
  summary: Partial<GoalSummary> = {},
): Goal => ({
  currencyCode: "EUR",
  goalKey: 1,
  name: "Trip",
  status: "active",
  targetAmount: 1_000,
  type: "save_up",
  summary: {
    assignedThisMonth: 50,
    availableAmount: 400,
    fundedHistorically: 400,
    monthlyShortfall: 50,
    progressPercentage: 40,
    remainingToTarget: 600,
    requiredMonthlyContribution: 100,
    spentAmount: 0,
    status: "on_track",
    ...summary,
  },
  ...overrides,
});

test("adds up what the goals being saved for hold, need and got", () => {
  assert.deepEqual(goalsTotal([goal(), goal({ goalKey: 2 })]), {
    assignedThisMonth: 100,
    available: 800,
    currency: "EUR",
    neededThisMonth: 200,
    percent: 40,
    target: 2_000,
  });
});

test("a goal past its target does not fill in for another", () => {
  const over = goal({}, { availableAmount: 3_000, progressPercentage: 300 });
  const empty = goal({}, { availableAmount: 0, progressPercentage: 0 });
  assert.equal(goalsTotal([over, empty])?.percent, 50);
});

test("a debt goal is not money set aside", () => {
  const debt = goal({ type: "debt_paydown", targetAmount: 9_000 });
  assert.equal(goalsTotal([goal(), debt])?.target, 1_000);
  assert.equal(goalsTotal([debt]), null);
});

test("goals in more than one currency are never added up", () => {
  assert.equal(goalsTotal([goal(), goal({ currencyCode: "USD" })]), null);
});

test("adds the goals up as each is shown", () => {
  const held = {
    assignedThisMonth: 3.5068,
    availableAmount: 6.0068,
    requiredMonthlyContribution: 123.4512,
  };
  const total = goalsTotal([goal({}, held), goal({ goalKey: 2 }, held)]);
  assert.equal(total?.available, 12);
  assert.equal(total?.assignedThisMonth, 7);
  assert.equal(total?.neededThisMonth, 246.92);
});
