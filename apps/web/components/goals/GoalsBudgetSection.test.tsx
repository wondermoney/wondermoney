// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import GoalsBudgetSection from "./GoalsBudgetSection";

const goals = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock("@/lib/api/goals/useGoals", () => ({
  default: () => ({ data: { goals: goals.current } }),
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
afterEach(cleanup);

const goal = (goalKey: number, summary: object) => ({
  currencyCode: "EUR",
  goalKey,
  name: `Goal ${goalKey}`,
  status: "active",
  summary: { availableAmount: 0, progressPercentage: 0, ...summary },
  targetAmount: 1000,
});

function show(...list: unknown[]) {
  goals.current = list;
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...budgetMessages }}
    >
      <GoalsBudgetSection />
    </NextIntlClientProvider>,
  );
}

test("a goal that lacks money this month is behind, with the amount", () => {
  show(goal(1, { monthlyShortfall: 50, status: "behind" }));
  expect(screen.getByText("Behind, €50.00 short this month")).toBeTruthy();
});

test("a debt that is never paid off says its payment is too low, with an amount only when one is missing", () => {
  const debt = { debtProjection: { paysOff: false }, status: "behind" };
  show(
    goal(1, { ...debt, monthlyShortfall: null }),
    goal(2, { ...debt, monthlyShortfall: 50 }),
  );
  expect(screen.getByText("Payment too low")).toBeTruthy();
  expect(
    screen.getByText("Payment too low, €50.00 short this month"),
  ).toBeTruthy();
});
