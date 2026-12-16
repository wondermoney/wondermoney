// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { Goal } from "@/lib/api/goals/types";

import messages from "../../messages/en/common.json";
import FundTransactionFromGoalDialog from "./FundTransactionFromGoalDialog";

const state = vi.hoisted(() => ({ goals: [] as Goal[] }));
vi.mock("@/lib/api/goals/useGoals", () => ({ default: () => ({ data: { goals: state.goals } }) }));
vi.mock("@/lib/api/goals/useFundGoalTransaction", () => ({ default: () => ({ mutateAsync: vi.fn(), isPending: false }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("keeps completed and archived goals out of the funding picker", () => {
  state.goals = [
    { goalKey: 1, name: "Reached goal", status: "completed", targetAmount: 100 },
    { goalKey: 2, name: "Archived goal", status: "archived", targetAmount: 100 },
  ];
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <FundTransactionFromGoalDialog transactionKey={3} maxAmount={20} currencyCode="EUR" isOpen onOpenChange={vi.fn()} />
    </NextIntlClientProvider>,
  );

  expect(screen.getByText(messages.goals["fund-transaction-no-goals"])).toBeTruthy();
  expect(screen.getByRole("button", { name: messages.goals["fund-transaction-submit"] })).toHaveProperty("disabled", true);
});
