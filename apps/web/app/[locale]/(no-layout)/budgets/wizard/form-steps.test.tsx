// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import budgetMessages from "../../../../../messages/en/budget.json";
import enMessages from "../../../../../messages/en/common.json";
import DependentsPage from "./dependents/page";
import HouseholdPage from "./household/page";
import { useBudgetWizardStore } from "./store";
import VisibilityPage from "./visibility/page";

const navigation = vi.hoisted(() => {
  const push = vi.fn();
  const replace = vi.fn();
  return { push, replace, params: new URLSearchParams(), router: { push, replace, refresh: () => {} } };
});

vi.mock("@/i18n/navigation", () => ({ useRouter: () => navigation.router }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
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
  useBudgetWizardStore.getState().reset();
  navigation.params.delete("from");
  navigation.push.mockClear();
  navigation.replace.mockClear();
});

function renderStep(step: React.ReactNode) {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enMessages, ...budgetMessages }}
    >
      {step}
    </NextIntlClientProvider>,
  );
}

const visibilityLabels = budgetMessages.budgetVisibility;

test("a new budget is a household budget unless the user picks personal", async () => {
  renderStep(<VisibilityPage />);

  assert.equal(
    (screen.getByRole("radio", { name: new RegExp(visibilityLabels.household) }) as HTMLInputElement).checked,
    true,
  );
  await userEvent.click(screen.getByRole("button", { name: enMessages.continue }));

  await vi.waitFor(() => assert.deepEqual(navigation.push.mock.calls, [["/budgets/wizard/household"]]));
  assert.equal(useBudgetWizardStore.getState().visibility, "household");
  assert.equal(useBudgetWizardStore.getState().spendingFirst, false);
});

test("the spending shortcut keeps the personal visibility choice and prioritizes suggestions", async () => {
  navigation.params.set("from", "spending");
  renderStep(<VisibilityPage />);

  await userEvent.click(screen.getByRole("radio", { name: new RegExp(visibilityLabels.personal) }));
  await userEvent.click(screen.getByRole("button", { name: enMessages.continue }));

  await vi.waitFor(() => assert.equal(navigation.push.mock.calls.length, 1));
  assert.equal(useBudgetWizardStore.getState().visibility, "personal");
  assert.equal(useBudgetWizardStore.getState().spendingFirst, true);
});

test("Continue on the household step saves the size and moves to dependents", async () => {
  renderStep(<HouseholdPage />);

  await userEvent.click(screen.getByRole("button", { name: enMessages.continue }));

  await vi.waitFor(() => assert.deepEqual(navigation.push.mock.calls, [["/budgets/wizard/dependents"]]));
  assert.deepEqual(useBudgetWizardStore.getState().household, { householdSize: 2 });
});

test("the household size the user picks with the slider is the one saved", async () => {
  renderStep(<HouseholdPage />);

  screen.getByRole("slider").focus();
  await userEvent.keyboard("{ArrowRight}");
  await userEvent.click(screen.getByRole("button", { name: enMessages.continue }));

  await vi.waitFor(() => assert.equal(navigation.push.mock.calls.length, 1));
  assert.deepEqual(useBudgetWizardStore.getState().household, { householdSize: 3 });
});

test("dependents left above a lowered household size are clamped, not blocked", async () => {
  const store = useBudgetWizardStore.getState();
  store.setHousehold({ householdSize: 2 });
  store.setDependents({ dependentsNum: 4 });
  renderStep(<DependentsPage />);

  await userEvent.click(screen.getByRole("button", { name: enMessages.continue }));

  await vi.waitFor(() => assert.deepEqual(navigation.push.mock.calls, [["/budgets/wizard/income"]]));
  assert.deepEqual(useBudgetWizardStore.getState().dependents, { dependentsNum: 2 });
});

test("Continue saves dependents after the browser translates the button label", async () => {
  useBudgetWizardStore.getState().setHousehold({ householdSize: 2 });
  renderStep(<DependentsPage />);

  screen.getByRole("slider").focus();
  await userEvent.keyboard("{ArrowRight}");

  const button = screen.getByRole("button", { name: enMessages.continue });
  const label = document
    .createTreeWalker(button, NodeFilter.SHOW_TEXT)
    .nextNode();
  assert.ok(label?.parentNode);
  // Chrome's page translation replaces the original text node with an element.
  const translation = document.createElement("font");
  translation.textContent = "Continuer";
  label.parentNode.replaceChild(translation, label);

  await userEvent.click(screen.getByRole("button", { name: "Continuer" }));

  await vi.waitFor(() =>
    assert.deepEqual(navigation.push.mock.calls, [["/budgets/wizard/income"]]),
  );
  assert.deepEqual(useBudgetWizardStore.getState().dependents, {
    dependentsNum: 1,
  });
  assert.equal(screen.getByRole("button", { name: "Continuer" }), button);
});
