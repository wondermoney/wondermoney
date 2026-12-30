// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { CalculatorGoalHandoffPayload } from "@/lib/calculator-handoff/schema";

import calculatorHandoffMessages from "../../messages/en/calculator-handoff.json";
import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import { CalculatorGoalHandoffReview } from "./CalculatorGoalHandoffReview";

const mocks = vi.hoisted(() => ({
  accounts: { accounts: [{}] } as Record<string, unknown>,
  pending: false,
  viewer: false,
  imports: true,
  bank: true,
  clearCookie: vi.fn(async () => undefined),
  createGoal: vi.fn(async (_body: unknown) => ({
    data: { goal: { goalKey: 42 } },
  })),
  replace: vi.fn(),
  track: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/lib/api/goals/useCreateGoal", () => ({
  default: () => ({ isPending: false, mutateAsync: mocks.createGoal }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: mocks.pending ? undefined : mocks.accounts,
    isPending: mocks.pending,
    isSuccess: !mocks.pending,
  }),
}));
vi.mock("@/lib/analytics/track", () => ({ track: mocks.track }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "new-user" }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    data: {
      members: [{ appuserKey: 1, role: mocks.viewer ? "viewer" : "owner" }],
      viewerAppuserKey: 1,
    },
    isSuccess: true,
  }),
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useConfirmedFeature: (
    select: (features: { bankSync: boolean; fileStorage: boolean }) => boolean,
  ) => select({ bankSync: mocks.bank, fileStorage: mocks.imports }),
}));
vi.mock("@/lib/calculator-handoff/client", () => ({
  clearCalculatorHandoffCookie: mocks.clearCookie,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  mocks.accounts = { accounts: [{}] };
  mocks.pending = false;
  mocks.viewer = false;
  mocks.imports = true;
  mocks.bank = true;
  mocks.clearCookie.mockClear();
  mocks.createGoal.mockClear();
  mocks.replace.mockClear();
  mocks.track.mockClear();
  mocks.toastError.mockClear();
  mocks.toastSuccess.mockClear();
});

const MESSAGES = {
  ...commonMessages,
  ...homeMessages,
  ...calculatorHandoffMessages,
};

const GOAL_HANDOFF: CalculatorGoalHandoffPayload = {
  currency: "EUR",
  goal: {
    monthlyContributionTarget: 120,
    presetKey: "irs_payable",
    targetAmount: 1440,
  },
  locale: "en",
  source: "toolIrsAnnual",
  target: "goal",
  version: 1,
};

function goalReview(handoff: CalculatorGoalHandoffPayload = GOAL_HANDOFF) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={MESSAGES}>
        <CalculatorGoalHandoffReview handoff={handoff} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function renderGoalReview(handoff?: CalculatorGoalHandoffPayload) {
  return render(goalReview(handoff));
}

// After cookie cleanup the account bridge navigates from a React effect.
function waitForNavigation(destination: string) {
  return waitFor(() => {
    assert.deepEqual(mocks.replace.mock.calls, [[destination]]);
  });
}

test("pre-fills goal proposal, lets user edit fields, saves only on confirm, and clears cookie", async () => {
  const user = userEvent.setup();
  renderGoalReview();

  assert.equal(mocks.createGoal.mock.calls.length, 0);

  const nameInput = screen.getByLabelText(
    commonMessages.goals.name,
  ) as HTMLInputElement;
  assert.equal(nameInput.value, "Annual IRS settlement");
  await user.clear(nameInput);
  await user.type(nameInput, "2026 IRS reserve");

  const targetInput = screen.getByLabelText(
    "Target amount",
  ) as HTMLInputElement;
  assert.equal(targetInput.value, "1440");
  await user.clear(targetInput);
  await user.type(targetInput, "1600");

  await user.click(screen.getByRole("button", { name: "Save goal" }));
  await waitForNavigation("/goals/42");

  assert.equal(mocks.createGoal.mock.calls.length, 1);
  assert.deepEqual(mocks.createGoal.mock.calls[0]?.[0], {
    description: undefined,
    monthlyContributionTarget: 120,
    name: "2026 IRS reserve",
    priority: 0,
    targetAmount: 1600,
    targetDate: undefined,
    type: "save_up",
  });
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
});

test("discarding clears the handoff cookie without creating a goal", async () => {
  const user = userEvent.setup();
  renderGoalReview();

  await user.click(screen.getByRole("button", { name: "Discard" }));
  await waitForNavigation("/goals");

  assert.equal(mocks.createGoal.mock.calls.length, 0);
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
});

test("does not save a contribution that rounds to zero", async () => {
  const user = userEvent.setup();
  renderGoalReview();
  const contribution = screen.getByLabelText(
    commonMessages.goals["monthly-contribution"],
  );
  await user.clear(contribution);
  await user.type(contribution, "0.001");
  await user.click(screen.getByRole("button", { name: "Save goal" }));

  assert.equal(mocks.createGoal.mock.calls.length, 0);
  screen.getByRole("alert");
});

test("pre-fills a savings goal's target date from the calculator's period, counted from today", async () => {
  vi.useFakeTimers({ now: new Date(2026, 0, 31, 12), toFake: ["Date"] });
  try {
    const user = userEvent.setup();
    renderGoalReview({
      currency: "EUR",
      goal: {
        monthlyContributionTarget: 151.23,
        presetKey: "savings_goal",
        targetAmount: 10000,
        targetMonths: 13,
      },
      locale: "en",
      source: "toolSavingsGoal",
      target: "goal",
      version: 1,
    });

    const nameInput = screen.getByLabelText(
      commonMessages.goals.name,
    ) as HTMLInputElement;
    assert.equal(nameInput.value, "Savings goal");

    await user.click(screen.getByRole("button", { name: "Save goal" }));

    assert.deepEqual(mocks.createGoal.mock.calls[0]?.[0], {
      description: undefined,
      monthlyContributionTarget: 151.23,
      name: "Savings goal",
      priority: 0,
      targetAmount: 10000,
      // 31 January 2026 plus 13 months: February 2027 has 28 days.
      targetDate: "2027-02-28",
      type: "save_up",
    });
  } finally {
    vi.useRealTimers();
  }
});

test("names an allowance goal after the allowance", () => {
  renderGoalReview({
    currency: "EUR",
    goal: { presetKey: "christmas_allowance", targetAmount: 987.65 },
    locale: "en",
    source: "toolChristmasAllowance",
    target: "goal",
    version: 1,
  });
  const nameInput = screen.getByLabelText(
    commonMessages.goals.name,
  ) as HTMLInputElement;
  assert.equal(nameInput.value, "Christmas allowance savings");
});

test("a FIRE goal says its amounts are in today's money, and every carried figure can be changed", async () => {
  const user = userEvent.setup();
  renderGoalReview({
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 800,
      presetKey: "financial_independence",
      targetAmount: 600000,
    },
    locale: "en",
    source: "pageFireCalculator",
    target: "goal",
    version: 1,
  });

  screen.getByText(/^From the FIRE calculator\./);
  const field = (label: string) =>
    screen.getByLabelText(label) as HTMLInputElement;
  const name = field(commonMessages.goals.name);
  const target = field("Target amount");
  const monthly = field(commonMessages.goals["monthly-contribution"]);
  const description = field(commonMessages.goals.description);
  assert.equal(name.value, "Financial independence (FIRE)");
  assert.equal(target.value, "600000");
  assert.equal(monthly.value, "800");
  assert.equal(
    description.value,
    "Amounts are in today's money. Raise them as prices go up.",
  );

  await user.clear(target);
  await user.type(target, "650000");
  await user.clear(monthly);
  await user.type(monthly, "900");
  await user.clear(description);
  await user.type(description, "Retire early");
  await user.click(screen.getByRole("button", { name: "Save goal" }));

  assert.deepEqual(mocks.createGoal.mock.calls[0]?.[0], {
    description: "Retire early",
    monthlyContributionTarget: 900,
    name: "Financial independence (FIRE)",
    priority: 0,
    targetAmount: 650000,
    targetDate: undefined,
    type: "save_up",
  });
});

test("a compound interest goal says its target counts an assumed return, and every carried figure can be changed", async () => {
  const user = userEvent.setup();
  renderGoalReview({
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 200,
      presetKey: "investment_goal",
      targetAmount: 144573,
      targetMonths: 240,
    },
    locale: "en",
    source: "toolCompoundInterest",
    target: "goal",
    version: 1,
  });

  screen.getByText(/^From the Compound interest calculator\./);
  const field = (label: string) =>
    screen.getByLabelText(label) as HTMLInputElement;
  const target = field("Target amount");
  const monthly = field(commonMessages.goals["monthly-contribution"]);
  const description = field(commonMessages.goals.description);
  assert.equal(field(commonMessages.goals.name).value, "Investment goal");
  assert.equal(target.value, "144573");
  assert.equal(monthly.value, "200");
  assert.equal(
    description.value,
    "The target includes the return assumed in the calculator, which isn't guaranteed. It isn't in today's money.",
  );

  await user.clear(target);
  await user.type(target, "100000");
  await user.clear(monthly);
  await user.type(monthly, "250");
  await user.clear(description);
  await user.click(screen.getByRole("button", { name: "Save goal" }));

  const now = new Date();
  const saved = mocks.createGoal.mock.calls[0]?.[0] as Record<string, unknown>;
  assert.match(
    String(saved.targetDate),
    new RegExp(
      `^${now.getFullYear() + 20}-${String(now.getMonth() + 1).padStart(2, "0")}-`,
    ),
  );
  assert.deepEqual(
    { ...saved, targetDate: undefined },
    {
      description: undefined,
      monthlyContributionTarget: 250,
      name: "Investment goal",
      priority: 0,
      targetAmount: 100000,
      targetDate: undefined,
      type: "save_up",
    },
  );
});

test("an allowance in twelfths pre-fills the monthly twelfth beside the year's net", () => {
  renderGoalReview({
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 93.75,
      presetKey: "christmas_allowance",
      targetAmount: 1125,
    },
    locale: "en",
    source: "toolChristmasAllowance",
    target: "goal",
    version: 1,
  });
  const value = (label: string) =>
    (screen.getByLabelText(label) as HTMLInputElement).value;
  assert.equal(value("Target amount"), "1125");
  assert.equal(value(commonMessages.goals["monthly-contribution"]), "93.75");
  assert.equal(value(commonMessages.goals.description), "");
});

test("the goal's amounts are in the viewer's own currency, not the first account's", () => {
  // The first account is a partner's, in EUR; the viewer keeps USD, which the list names.
  mocks.accounts = {
    accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: "EUR" } } }],
    currencyCode: "USD",
  };
  const { container } = renderGoalReview();

  assert.match(container.textContent ?? "", /USD/);
  assert.doesNotMatch(container.textContent ?? "", /EUR/);
});

test("saving a goal with no accounts offers a direct bank connection and records only the interaction", async () => {
  mocks.accounts = { accounts: [] };
  const user = userEvent.setup();
  renderGoalReview();
  await user.click(screen.getByRole("button", { name: "Save goal" }));

  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.equal(mocks.replace.mock.calls.length, 0);
  assert.equal(
    document.activeElement,
    screen.getByRole("heading", {
      name: calculatorHandoffMessages.calculatorHandoff.bridge.goal,
    }),
  );
  await user.click(screen.getByRole("button", { name: "Connect a bank" }));
  assert.deepEqual(mocks.replace.mock.calls, [["/?start=connect"]]);
  assert.deepEqual(mocks.track.mock.calls, [
    [
      "in_app_nudge_interacted",
      { action: "shown", nudge: "calculator_review" },
    ],
    [
      "in_app_nudge_interacted",
      { action: "clicked", nudge: "calculator_review" },
    ],
    [
      "in_app_nudge_interacted",
      { action: "shown", nudge: "calculator_bridge" },
    ],
    [
      "in_app_nudge_interacted",
      { action: "clicked", nudge: "calculator_bridge" },
    ],
  ]);
});

test("discard waits for accounts and offers manual setup without file storage", async () => {
  mocks.accounts = { accounts: [] };
  mocks.pending = true;
  mocks.imports = false;
  const user = userEvent.setup();
  const view = renderGoalReview();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  screen.getByRole("status");
  assert.equal(mocks.replace.mock.calls.length, 0);
  mocks.pending = false;
  view.rerender(goalReview());
  assert.equal(screen.queryByText(/import/i), null);
  await user.click(
    screen.getByRole("button", { name: "Add an account by hand" }),
  );
  assert.deepEqual(mocks.replace.mock.calls, [["/?start=manual"]]);
  assert.equal(mocks.createGoal.mock.calls.length, 0);
});

test("a viewer goes straight to goals even with no visible accounts", async () => {
  mocks.viewer = true;
  mocks.accounts = { accounts: [] };
  const user = userEvent.setup();
  renderGoalReview();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await waitForNavigation("/goals");
  assert.equal(mocks.track.mock.calls.length, 2);
});

test("without bank sync, the first account can still start with an import", async () => {
  mocks.accounts = { accounts: [] };
  mocks.bank = false;
  const user = userEvent.setup();
  renderGoalReview();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  assert.equal(screen.queryByRole("button", { name: "Connect a bank" }), null);
  await user.click(screen.getByRole("button", { name: "Import a statement" }));
  assert.deepEqual(mocks.replace.mock.calls, [["/?start=import"]]);
});
