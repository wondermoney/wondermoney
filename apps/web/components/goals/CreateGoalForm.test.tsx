// @vitest-environment jsdom
/**
 * A new goal is kept in its owner's currency (the API refuses another), so its amounts are
 * labelled with the viewer's own currency, as the accounts list names it, never with the first
 * account's, which may be a partner's (#1537).
 */
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import CreateGoalForm from "./CreateGoalForm";

const mocks = vi.hoisted(() => ({
  accounts: { accounts: [] } as Record<string, unknown>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: mocks.accounts }),
}));
vi.mock("@/lib/api/loan/useLoans", () => ({
  default: () => ({ data: { loans: [] } }),
}));
vi.mock("@/lib/api/goals/useCreateGoal", () => ({
  default: () => ({ isPending: false, mutateAsync: vi.fn() }),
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
