// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import categories from "../../messages/en/categories.json";
import common from "../../messages/en/common.json";
import home from "../../messages/en/home.json";
import household from "../../messages/en/household.json";
import onboarding from "../../messages/en/onboarding.json";
import AccountsEmptyStateV2 from "./AccountsEmptyStateV2";

const h = vi.hoisted(() => ({
  importAvailable: true,
  role: "member" as "member" | "viewer" | "loading",
  search: "",
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search),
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
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    errorUpdateCount: 0,
    isSuccess: h.role !== "loading",
    data:
      h.role === "loading"
        ? undefined
        : {
            viewerAppuserKey: 1,
            members: [{ appuserKey: 1, role: h.role }],
          },
  }),
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.importAvailable,
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: ({ trigger }: { trigger?: React.ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="link-bank" /> : null,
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
  h.role = "member";
  h.search = "";
  h.push.mockReset();
});

function emptyPage() {
  return (
    <NextIntlClientProvider
      locale="en"
      messages={{
        ...common,
        ...home,
        ...categories,
        ...onboarding,
        ...household,
      }}
    >
      <AccountsEmptyStateV2 />
    </NextIntlClientProvider>
  );
}

function renderEmpty() {
  return render(emptyPage());
}

test("the account empty state opens quick manual add directly and routes import to the persistent Home flow", async () => {
  renderEmpty();
  screen.getByRole("button", { name: home.homeOverview.noAccounts.connect });
  await userEvent.click(
    screen.getByRole("button", { name: home.homeOverview.noAccounts.manual }),
  );
  screen.getByTestId("quick-manual-account");
  await userEvent.click(
    screen.getByRole("button", { name: home.homeOverview.noAccounts.import }),
  );
  assert.deepEqual(h.push.mock.calls, [["/?start=import"]]);
});

test("empty-state import respects file storage", () => {
  h.importAvailable = false;
  renderEmpty();
  assert.equal(
    screen.queryByRole("button", { name: home.homeOverview.noAccounts.import }),
    null,
  );
  screen.getByRole("button", { name: home.homeOverview.noAccounts.manual });
});

test.each(["manual", "sync"])(
  "viewers see an explanation and no creation path, including a %s link",
  (mode) => {
    h.role = "loading";
    h.search = `add=true&firstRun=${mode}`;
    const { rerender } = renderEmpty();
    assert.ok(
      !screen.queryByRole("button", {
        name: home.homeOverview.noAccounts.manual,
      }),
    );
    assert.ok(!screen.queryByTestId("quick-manual-account"));
    assert.ok(!screen.queryByTestId("link-bank"));
    assert.ok(!screen.queryByText(household.household.guide.viewer));
    h.role = "viewer";
    rerender(emptyPage());
    const {
      manual,
      connect,
      import: importLabel,
    } = home.homeOverview.noAccounts;
    for (const name of [manual, importLabel, connect]) {
      assert.ok(!screen.queryByRole("button", { name }));
    }
    assert.ok(!screen.queryByTestId("quick-manual-account"));
    assert.ok(!screen.queryByTestId("link-bank"));
    screen.getByText(household.household.guide.empty);
    screen.getByText(household.household.guide.viewer);
  },
);
