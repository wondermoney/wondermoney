// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { Account } from "@/lib/api/account/useAccounts";
import type { BudgetVisibility } from "@/lib/budget/visibility";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import BudgetAccountSelectModal from "./BudgetAccountSelectModal";

const access = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => access,
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  access.canWrite = true;
});

const messages = { ...commonMessages, ...budgetMessages };

const account = (accountKey: number, accountName: string, isPrivate: boolean) =>
  ({
    accountKey,
    accountName,
    isPrivate,
    accountFinancialInstitutionKey: null,
  }) as Account;

const accounts = [
  account(1, "Joint current", false),
  account(2, "My savings", true),
  account(3, "Groceries card", false),
];

function renderModal(
  visibility: BudgetVisibility,
  linked: number[],
  onAccountsSelected = vi.fn(async () => {}),
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetAccountSelectModal
        isOpen
        isLoadingRequisition={false}
        accounts={accounts}
        budgetAccounts={linked.map((accountKey) => ({
          accountKey,
          accountName: String(accountKey),
        }))}
        budgetVisibility={visibility}
        setOpen={() => {}}
        onAccountsSelected={onAccountsSelected}
        onAddSyncAccountClick={() => {}}
        onAddOfflineAccountClick={() => {}}
      />
    </NextIntlClientProvider>,
  );
  return onAccountsSelected;
}

test("a viewer reads only linked, eligible accounts without any editing controls", () => {
  access.canWrite = false;
  renderModal("household", [2, 3]);

  assert.ok(screen.getByText("Groceries card"));
  assert.ok(!screen.queryByText("Joint current"));
  assert.ok(!screen.queryByText("My savings"));
  assert.ok(!screen.queryByRole("checkbox"));
  assert.ok(!screen.queryByText(commonMessages.save));
  assert.ok(!screen.queryByText(commonMessages["add-new-account"]));
});

test("a viewer with no links is not prompted to link an account", () => {
  access.canWrite = false;
  renderModal("household", []);
  assert.ok(!screen.queryByRole("dialog"));
  assert.ok(!screen.queryByRole("button"));
});

test("a household budget is not offered private accounts, and says why", () => {
  renderModal("household", []);

  assert.ok(screen.getByLabelText("Joint current"));
  assert.ok(screen.getByLabelText("Groceries card"));
  assert.equal(screen.queryByLabelText("My savings"), null);
  assert.ok(
    screen.getByText(budgetMessages.budgetVisibility["private-accounts-excluded"]),
  );
});

test("a personal budget is offered every account, private ones included", () => {
  renderModal("personal", []);

  assert.ok(screen.getByLabelText("Joint current"));
  assert.ok(screen.getByLabelText("My savings"));
  assert.equal(
    screen.queryByText(budgetMessages.budgetVisibility["private-accounts-excluded"]),
    null,
  );
});

test("saving a household budget never sends back a private account it was linked to", async () => {
  const onAccountsSelected = renderModal("household", [2, 3]);

  await userEvent.click(screen.getByLabelText("Joint current"));
  await userEvent.click(screen.getByRole("button", { name: commonMessages.save }));

  await vi.waitFor(() => assert.equal(onAccountsSelected.mock.calls.length, 1));
  assert.deepEqual(onAccountsSelected.mock.calls[0], [[3, 1]]);
});

test("keeps an edited selection when updated account data arrives", async () => {
  const onAccountsSelected = vi.fn(async () => {});
  const modal = (visibleAccounts: Account[]) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetAccountSelectModal
        isOpen
        isLoadingRequisition={false}
        accounts={visibleAccounts}
        budgetAccounts={[{ accountKey: 3, accountName: "Groceries card" }]}
        budgetVisibility="household"
        setOpen={() => {}}
        onAccountsSelected={onAccountsSelected}
        onAddSyncAccountClick={() => {}}
        onAddOfflineAccountClick={() => {}}
      />
    </NextIntlClientProvider>
  );
  const view = render(modal(accounts));
  await userEvent.click(screen.getByLabelText("Joint current"));
  view.rerender(modal([account(1, "Renamed joint account", false), ...accounts.slice(1)]));
  assert.equal(screen.getByLabelText("Renamed joint account").getAttribute("aria-checked"), "true");
  await userEvent.click(screen.getByRole("button", { name: commonMessages.save }));
  assert.deepEqual(onAccountsSelected.mock.calls, [[[3, 1]]]);
});
