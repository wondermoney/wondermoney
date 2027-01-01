// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OnboardingGoal } from "@wondermoney/shared/onboarding-goals";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { getFirstRunState } from "@/lib/onboarding/firstRunOnboarding";

import common from "../../../messages/en/common.json";
import onboarding from "../../../messages/en/onboarding.json";
import FirstAction from "./FirstAction";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  complete: vi.fn(),
  save: vi.fn(),
  viewer: false,
  needsKey: true,
  files: true,
}));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => ({ id: "new" }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: "a",
  useRouter: () => ({ replace: h.replace }),
}));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
vi.mock("@/lib/account/useBankConnectionResult", () => ({
  useBankConnectionResult: () => null,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] } }),
}));
vi.mock("@/lib/api/user/useBankLinkCredential", () => ({
  default: () => ({ credentialRequired: h.needsKey }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer,
  }),
}));
vi.mock("@/lib/onboarding/onboarding-goals", () => ({
  saveOnboardingGoals: h.save,
}));
vi.mock("@/components/onboarding/OnboardingGoalsUpload", () => ({
  default: () => null,
}));
vi.mock("./useRecordFirstRunCompletion", () => ({
  useRecordFirstRunCompletion: () => h.complete,
}));
vi.mock("@/components/settings/BankProvider/EnableBankingSetupWizard", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="wizard" /> : null,
}));
vi.mock("@/components/settings/Connections/SimplefinConnectButton", () => ({
  useSimplefinAvailable: () => false,
}));
vi.mock("@/components/settings/Connections/SimplefinConnectDialog", () => ({
  default: () => null,
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: ({ page }: { page: string }) => <div>{page}</div>,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: () => <div data-testid="manual" />,
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  default: () => <div data-testid="import" />,
}));
vi.mock("@/components/example/ExampleDataOption", () => ({
  ExampleDataOption: () => null,
}));
vi.mock("@/components/auth/SecurityDetails", () => ({
  SecurityDetails: () => null,
}));

const t = onboarding.onboarding.firstAction;
function start(goal: OnboardingGoal) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider
      client={queryClientWithInstance(
        instanceFeatures({
          fileStorage: h.files,
          bankSync: true,
          bankSyncProviders: ["enable_banking"],
        }),
      )}
    >
      <NextIntlClientProvider
        messages={{ ...common, ...onboarding }}
        locale="en"
      >
        <FirstAction initialGoal={goal} userId="new" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
  h.needsKey = true;
  h.files = true;
  h.viewer = false;
});

test("finish later is in the header and goes directly home without creating data", async () => {
  const user = start("budget");
  const later = screen.getByRole("button", { name: t.later });
  assert.ok(later.closest("header"));
  await user.click(later);
  assert.equal(getFirstRunState("new").accountStep, "skipped");
  assert.deepEqual(h.complete.mock.calls, [["new"]]);
  assert.deepEqual(h.replace.mock.calls, [["/"]]);
});

test("back changes the goal without repeating registration", async () => {
  const user = start("all_in_one");
  await user.click(screen.getAllByRole("button", { name: common.back })[0]!);
  await user.click(screen.getByTestId("signup-goal-budget"));
  assert.deepEqual(h.save.mock.calls[0]?.[0], ["budget"]);
  assert.deepEqual(getFirstRunState("new").selectedGoals, ["budget"]);
  await user.click(await screen.findByTestId("first-action-budget"));
  assert.deepEqual(h.replace.mock.calls, [["/budgets/wizard/visibility"]]);
});

test("bank setup opens the wizard, or goes straight to consent with an active key", async () => {
  const user = start("all_in_one");
  await user.click(screen.getByRole("button", { name: t.connect.setupCta }));
  assert.ok(screen.getByTestId("wizard"));
  assert.equal(h.complete.mock.calls.length, 0);
  cleanup();
  h.needsKey = false;
  start("all_in_one");
  await user.click(screen.getByRole("button", { name: t.connect.cta }));
  assert.ok(screen.getByText("en/onboarding/sync"));
});

test("statement import falls back to manual entry when the server has no file storage", async () => {
  const user = start("spending");
  await user.click(screen.getByTestId("first-action-import"));
  assert.ok(screen.getByTestId("import"));
  cleanup();
  h.files = false;
  start("spending");
  await user.click(screen.getByTestId("first-action-manual"));
  assert.ok(screen.getByTestId("manual"));
});

test("decide later offers choices, and a viewer only gets the way home", async () => {
  const user = start("exploring");
  await user.click(screen.getByRole("button", { name: t.portfolio.title }));
  assert.deepEqual(h.replace.mock.calls, [["/portfolio?create=true"]]);
  cleanup();
  h.viewer = true;
  start("all_in_one");
  assert.equal(screen.queryByTestId("first-action-connect"), null);
  assert.ok(screen.getByRole("button", { name: t.viewer.cta }));
});
