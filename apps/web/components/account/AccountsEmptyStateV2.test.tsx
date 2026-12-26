// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import categories from "../../messages/en/categories.json";
import common from "../../messages/en/common.json";
import home from "../../messages/en/home.json";
import onboarding from "../../messages/en/onboarding.json";
import AccountsEmptyStateV2 from "./AccountsEmptyStateV2";

const h = vi.hoisted(() => ({
  importAvailable: true,
  viewer: false,
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push }),
  Link: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [], currencyCode: "EUR" } }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("@/lib/account/useOpenCreatedAccount", () => ({
  useOpenCreatedAccount: () => vi.fn(),
}));
vi.mock("@/lib/household/useIsHouseholdViewer", () => ({
  useIsHouseholdViewer: () => h.viewer,
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.importAvailable,
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: ({ isOpen, quickAdd }: { isOpen: boolean; quickAdd?: boolean }) =>
    isOpen ? (
      <div data-testid={quickAdd ? "quick-manual-account" : "manual-account"} />
    ) : null,
}));

afterEach(() => {
  cleanup();
  h.importAvailable = true;
  h.viewer = false;
  h.push.mockReset();
});

function renderEmpty() {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...common, ...home, ...categories, ...onboarding }}
    >
      <AccountsEmptyStateV2 />
    </NextIntlClientProvider>,
  );
}

test("the account empty state opens quick manual add directly and routes import to the persistent Home flow", async () => {
  renderEmpty();
  await userEvent.click(
    screen.getByRole("button", { name: home.homeOverview.noAccounts.manual }),
  );
  screen.getByTestId("quick-manual-account");
  await userEvent.click(
    screen.getByRole("button", { name: home.homeOverview.noAccounts.import }),
  );
  assert.deepEqual(h.push.mock.calls, [["/?start=import"]]);
});

test("empty-state import respects file storage and the quick actions stay hidden from viewers", () => {
  h.importAvailable = false;
  const unavailable = renderEmpty();
  assert.equal(
    screen.queryByRole("button", { name: home.homeOverview.noAccounts.import }),
    null,
  );
  screen.getByRole("button", { name: home.homeOverview.noAccounts.manual });
  unavailable.unmount();
  h.viewer = true;
  renderEmpty();
  assert.equal(
    screen.queryByRole("button", { name: home.homeOverview.noAccounts.manual }),
    null,
  );
});
