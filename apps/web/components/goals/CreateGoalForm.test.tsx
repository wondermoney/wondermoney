// @vitest-environment jsdom
/**
 * A new goal is kept in its owner's currency (the API refuses another), so its amounts are
 * labelled with the viewer's own currency, as the accounts list names it, never with the first
 * account's, which may be a partner's (#1537).
 */
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import CreateGoalForm from "./CreateGoalForm";

const mocks = vi.hoisted(() => ({
  loans: [] as Record<string, unknown>[],
  create: vi.fn(),
  accounts: { accounts: [] } as Record<string, unknown>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: mocks.accounts }),
}));
vi.mock("@/lib/api/loan/useLoans", () => ({
  default: () => ({ data: { loans: mocks.loans } }),
}));
vi.mock("@/lib/api/goals/useCreateGoal", () => ({
  default: () => ({ isPending: false, mutateAsync: mocks.create }),
}));

beforeAll(() => {
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  mocks.loans = [];
  mocks.create.mockReset();
  mocks.accounts = { accounts: [] };
});

function renderForm() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={commonMessages}
        onError={() => {}}
      >
        <CreateGoalForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("the target amount is in the viewer's own currency, not the first account's", () => {
  // The first account is a partner's, in EUR; the viewer keeps USD, which the list names.
  mocks.accounts = {
    accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: "EUR" } } }],
    currencyCode: "USD",
  };
  renderForm();

  const target = screen.getByLabelText(
    new RegExp(commonMessages.goals["target-amount"]),
  );
  const field = target.closest("div")?.parentElement;
  assert.match(field?.textContent ?? "", /USD/);
  assert.doesNotMatch(document.body.textContent ?? "", /EUR/);
});

function input(name: string) {
  const field = document.querySelector<HTMLInputElement>(
    `input[name="${name}"]`,
  );
  assert.ok(field, name);
  return field;
}

function renderWithLoans(currencyCode = "EUR") {
  mocks.accounts = { accounts: [], currencyCode };
  mocks.loans = [
    {
      loanKey: 1,
      name: "Mortgage",
      currency: { code: "EUR" },
      outstandingPrincipal: 5000,
      annualInterestRateBps: 325,
      regularPaymentAmount: 220,
    },
    {
      loanKey: 2,
      name: "Car loan",
      currency: { code: "EUR" },
      outstandingPrincipal: 800,
      annualInterestRateBps: null,
      regularPaymentAmount: null,
    },
  ];
  mocks.create.mockResolvedValue({ data: {} });
  renderForm();
}

async function switchToDebt() {
  await userEvent.click(
    screen.getByRole("radio", {
      name: new RegExp(commonMessages.goals["type-debt_paydown"]),
    }),
  );
}

async function selectLoan(name: RegExp) {
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(await screen.findByRole("option", { name }));
}

test("linking a loan suggests a neutral goal name, since the household sees goals and only its owner a loan", async () => {
  renderWithLoans();
  await switchToDebt();
  await selectLoan(/Mortgage/);
  assert.equal(input("name").value, commonMessages.goals["debt-default-name"]);
  await userEvent.click(
    screen.getByRole("button", { name: commonMessages.goals.create }),
  );
  await vi.waitFor(() => assert.equal(mocks.create.mock.calls.length, 1));
  const body = mocks.create.mock.calls[0]?.[0];
  assert.equal(body.loanKey, 1);
  assert.doesNotMatch(JSON.stringify(body), /Mortgage/);
});

test("linking a loan keeps a name typed before, the loan's own included", async () => {
  renderWithLoans();
  await switchToDebt();
  fireEvent.change(input("name"), { target: { value: "Mortgage" } });
  await selectLoan(/Mortgage/);
  assert.equal(input("name").value, "Mortgage");
});

test("changing loans keeps the typed name and clears unavailable loan terms", async () => {
  renderWithLoans();
  await switchToDebt();
  await selectLoan(/Mortgage/);
  assert.equal(input("interestRate").value, "3.25");
  assert.equal(input("minimumPayment").value, "220");
  await selectLoan(/Car loan/);
  assert.equal(input("currentBalance").value, "800");
  assert.equal(input("interestRate").value, "");
  assert.equal(input("minimumPayment").value, "");
  assert.equal(input("name").value, commonMessages.goals["debt-default-name"]);
  fireEvent.change(input("name"), { target: { value: "My debt" } });
  await selectLoan(/Mortgage/);
  assert.equal(input("name").value, "My debt");
});

test("linking a foreign loan copies its rate without relabelling cash amounts", async () => {
  renderWithLoans("USD");
  await switchToDebt();
  await selectLoan(/Mortgage/);
  assert.equal(input("interestRate").value, "3.25");
  assert.equal(input("currentBalance").value, "");
  assert.equal(input("minimumPayment").value, "");
});

test("a hidden invalid extra payment cannot block creating a savings goal", async () => {
  renderWithLoans();
  await switchToDebt();
  fireEvent.change(input("extraPayment"), { target: { value: "-5" } });
  assert.equal(input("extraPayment").value, "-5");
  await userEvent.click(
    screen.getByRole("radio", {
      name: new RegExp(commonMessages.goals["type-save_up"]),
    }),
  );
  fireEvent.change(input("name"), { target: { value: "Bike" } });
  fireEvent.change(input("targetAmount"), { target: { value: "500" } });
  await userEvent.click(
    screen.getByRole("button", { name: commonMessages.goals.create }),
  );
  await vi.waitFor(() => assert.equal(mocks.create.mock.calls.length, 1));
  const body = mocks.create.mock.calls[0]?.[0];
  assert.equal(body.type, "save_up");
  assert.equal(body.targetAmount, 500);
  assert.equal(body.extraPayment, undefined);
});

test("a hidden invalid savings contribution cannot block a debt goal", async () => {
  renderWithLoans();
  await userEvent.click(
    screen.getByRole("button", {
      name: commonMessages.goals["advanced-options"],
    }),
  );
  fireEvent.change(input("monthlyContributionTarget"), {
    target: { value: "-5" },
  });
  await switchToDebt();
  await selectLoan(/Mortgage/);
  await userEvent.click(
    screen.getByRole("button", { name: commonMessages.goals.create }),
  );
  await vi.waitFor(() => assert.equal(mocks.create.mock.calls.length, 1));
  const body = mocks.create.mock.calls[0]?.[0];
  assert.equal(body.type, "debt_paydown");
  assert.equal(body.currentBalance, 5000);
  assert.equal(body.minimumPayment, 220);
  assert.equal(body.monthlyContributionTarget, undefined);
});

test("refuses more decimals than the viewer's currency has", async () => {
  mocks.accounts = { accounts: [], currencyCode: "JPY" };
  renderForm();
  fireEvent.change(input("name"), { target: { value: "Bike" } });
  fireEvent.change(input("targetAmount"), { target: { value: "500.5" } });
  const create = () =>
    userEvent.click(
      screen.getByRole("button", { name: commonMessages.goals.create }),
    );
  await create();
  assert.ok(await screen.findByText(commonMessages["invalid-amount"]));
  assert.equal(mocks.create.mock.calls.length, 0);

  fireEvent.change(input("targetAmount"), { target: { value: "500" } });
  await create();
  await vi.waitFor(() =>
    assert.equal(mocks.create.mock.calls[0]?.[0].targetAmount, 500),
  );
});
