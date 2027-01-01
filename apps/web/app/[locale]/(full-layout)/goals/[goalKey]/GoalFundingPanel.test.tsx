// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import type { Goal, GoalSummary } from "@/lib/api/goals/types";
import messages from "@/messages/en/common.json";

import GoalFundingPanel from "./GoalFundingPanel";

vi.mock("@/lib/goals/useFormatGoalCurrency", () => ({
  useFormatGoalCurrency: () => (value: number, currency: string) =>
    new Intl.NumberFormat("en", { currency, style: "currency" }).format(value),
}));

it("shows what an older target with more decimals needs rounded up", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <GoalFundingPanel
        goal={{ currencyCode: "EUR" } as Goal}
        summary={
          {
            assignedThisMonth: 0,
            monthlyShortfall: 123.46,
            requiredMonthlyContribution: 123.4512,
          } as GoalSummary
        }
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getAllByText("€123.46")).toHaveLength(2);
});

it("shows assigned, needed and short figures that add up", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <GoalFundingPanel
        goal={{ currencyCode: "EUR" } as Goal}
        summary={
          {
            assignedThisMonth: 6.0068,
            monthlyShortfall: 327.34,
            requiredMonthlyContribution: 333.34,
          } as GoalSummary
        }
      />
    </NextIntlClientProvider>,
  );
  for (const figure of ["€6.00", "€333.34", "€327.34"])
    expect(screen.getByText(figure)).toBeTruthy();
});
