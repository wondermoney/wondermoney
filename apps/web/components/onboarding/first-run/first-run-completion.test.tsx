// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import {
  getFirstRunState,
  patchFirstRunState,
} from "@/lib/onboarding/firstRunOnboarding";

import commonMessages from "../../../messages/en/common.json";
import onboardingMessages from "../../../messages/en/onboarding.json";
import FirstRunCompleteStep from "./FirstRunCompleteStep";
import FirstRunRestoreStep from "./FirstRunRestoreStep";

/*
 * Onboarding is counted when its completion is saved, on the completion step's arrival or once a
 * restore is back, and only once: most people never press the last button. The completion's
 * other ways out land somewhere that works.
 */

const messages = { ...commonMessages, ...onboardingMessages };
const copy = messages.onboarding.firstRun.completion;

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  completeServer: vi.fn(),
  footer: null as ReactNode,
  onRestored: null as null | (() => void),
}));

vi.mock("@/lib/analytics/track", () => ({ track: h.capture }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: h.replace }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("./FirstRunOnboardingRouteShell", () => ({
  useFirstRunOnboardingFooter: () => (footer: ReactNode) => {
    h.footer = footer;
  },
}));
vi.mock("@/lib/api/user/useCompleteVersionedOnboarding", () => ({
  default: () => ({ mutate: h.completeServer }),
}));
vi.mock("@/components/rules/RulePresetOffer", () => ({
  RulePresetOffer: () => null,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: [], currencyCode: "USD" },
    isPending: false,
  }),
}));
vi.mock("@/lib/api/user/useDataRestore", () => ({
  useDataRestoreOverview: () => ({ data: undefined }),
}));
vi.mock("@/components/settings/DataRestore", () => ({
  currentRestore: () => undefined,
  default: ({ onRestored }: { onRestored: () => void }) => {
    h.onRestored = onRestored;
    return null;
  },
}));

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    value: memoryStorage(),
  });
});

afterEach(() => {
  cleanup();
  h.capture.mockClear();
  h.replace.mockClear();
  h.push.mockClear();
  h.completeServer.mockClear();
  h.footer = null;
  h.onRestored = null;
});

function withIntl(node: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      {node}
    </NextIntlClientProvider>
  );
}

/** Arrive on the completion step as the route shell leaves the state: on the step, in progress. */
function arriveOnCompletion(
  patch: Parameters<typeof patchFirstRunState>[0] = {},
) {
  patchFirstRunState(
    { status: "in_progress", currentStep: "completion", ...patch },
    "user-1",
  );
  return render(withIntl(<FirstRunCompleteStep />));
}

async function pressFooter(name: string) {
  const footer = render(withIntl(h.footer));
  await userEvent.click(footer.getByRole("button", { name }));
  footer.unmount();
}

test("arriving on the completion step saves and counts the completion once", async () => {
  const view = arriveOnCompletion({ accountStep: "connected" });

  assert.deepEqual(h.capture.mock.calls, [["onboarding_completed"]]);
  assert.ok(getFirstRunState("user-1").completedAt);
  assert.equal(h.completeServer.mock.calls.length, 1);

  // Showing the step again, or pressing its button, counts nothing more.
  view.rerender(withIntl(<FirstRunCompleteStep />));
  cleanup();
  render(withIntl(<FirstRunCompleteStep />));
  await pressFooter(copy.cta);

  assert.deepEqual(h.capture.mock.calls, [["onboarding_completed"]]);
  assert.deepEqual(h.replace.mock.calls, [["/"]]);
});

test("Connect an account instead opens the accounts page's add-account dialog, not onboarding again", async () => {
  arriveOnCompletion({ accountStep: "skipped" });
  await pressFooter(copy.connectInstead);

  assert.deepEqual(h.replace.mock.calls, [["/accounts?add=true"]]);
  assert.deepEqual(h.push.mock.calls, []);
});

test("an account added by hand is opened on its first transactions", async () => {
  arriveOnCompletion({ accountStep: "manual_added", manualAccountKey: 31 });
  await pressFooter(copy.addTransactions);

  assert.deepEqual(h.replace.mock.calls, [["/accounts/31"]]);
});

test("without a kept manual account, the completion offers only the dashboard", () => {
  arriveOnCompletion({ accountStep: "manual_added" });
  const footer = render(withIntl(h.footer));

  footer.getByRole("button", { name: copy.cta });
  assert.equal(
    footer.queryByRole("button", { name: copy.addTransactions }),
    null,
  );
  assert.equal(
    footer.queryByRole("button", { name: copy.connectInstead }),
    null,
  );
});

test("the example amounts are in the reader's currency", () => {
  const { container } = arriveOnCompletion({ accountStep: "connected" });

  assert.match(container.textContent ?? "", /\$16,090/);
  assert.doesNotMatch(container.textContent ?? "", /€/);
});

test("a restore completes onboarding and counts it once", () => {
  patchFirstRunState(
    { status: "in_progress", currentStep: "welcome" },
    "user-1",
  );
  render(withIntl(<FirstRunRestoreStep />));
  assert.deepEqual(h.capture.mock.calls, []);

  act(() => h.onRestored!());
  act(() => h.onRestored!());

  assert.equal(getFirstRunState("user-1").status, "completed");
  assert.deepEqual(h.capture.mock.calls, [["onboarding_completed"]]);
});
