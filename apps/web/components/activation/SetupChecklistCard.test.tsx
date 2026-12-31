// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import { SetupChecklistCard } from "./SetupChecklistCard";

vi.mock("@/lib/api/user/useProfile", () => ({ useIsDemoProfile: () => false }));
vi.mock("@/lib/utils/useDismissibleActivation", () => ({
  useDismissibleActivation: () => ({ isDismissed: false, dismiss: () => {} }),
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

async function renderChecklist(
  hideAccountStep?: boolean,
  { hasAccount = false, hasTransactions = false } = {},
) {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <SetupChecklistCard
        hasAccount={hasAccount}
        hasTransactions={hasTransactions}
        hasBudget={false}
        hasPortfolio={false}
        hideAccountStep={hideAccountStep}
      />
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Show onboarding steps" }));
}

test("lists the account step by default", async () => {
  await renderChecklist();

  screen.getByText("Connect or add your accounts");
  screen.getByLabelText("0 of 4 steps complete");
});

test("leaves the account step out while the no-accounts card asks for it", async () => {
  await renderChecklist(true);

  assert.equal(screen.queryByText("Connect or add your accounts"), null);
  screen.getByText("Add your transactions");
  screen.getByLabelText("0 of 3 steps complete");
});

test("leaves both starting steps out beside the spending card", () => {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <SetupChecklistCard hasAccount hasTransactions hasBudget={false} hasPortfolio={false} onboardingGoals={["budget"]} hideStartSteps />
    </NextIntlClientProvider>,
  );
  screen.getByText("Build a budget from your spending");
  screen.getByLabelText("0 of 2 steps complete");
});

test("asks for transactions, leading to where they go in, until one exists", async () => {
  await renderChecklist(false, { hasAccount: true });

  const step = screen.getByRole("link", { name: /Add your transactions/ });
  assert.equal(step.getAttribute("href"), "/accounts/transactions");
  assert.match(step.textContent ?? "", /Incomplete/);
  assert.equal(screen.queryByText("Review your transactions"), null);
});

test("the transactions step is done once a real transaction exists", async () => {
  await renderChecklist(false, { hasAccount: true, hasTransactions: true });

  const step = screen.getByRole("link", { name: /Add your transactions/ });
  assert.match(step.textContent ?? "", /Complete/);
  assert.doesNotMatch(step.textContent ?? "", /Incomplete/);
  screen.getByLabelText("2 of 4 steps complete");
});

test.each([
  ["budget", "/budgets/wizard/visibility?from=spending"],
  ["investments_net_worth", "/portfolio?create=true"],
  ["financial_freedom", "/goals?create=true"],
  ["credit_card", "/accounts?add=true"],
])("shows the first unfinished %s action without expanding", async (goal, href) => {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <SetupChecklistCard
        hasAccount hasTransactions hasBudget={false} hasPortfolio={false}
        hasCard={false} hasGoal={false} onboardingGoals={[goal]}
      />
    </NextIntlClientProvider>,
  );
  assert.equal(screen.getByRole("link").getAttribute("href"), href);
  await userEvent.click(screen.getByRole("button", { name: "Show onboarding steps" }));
  assert.equal(screen.getAllByRole("link")[0]?.getAttribute("href"), href);
});
