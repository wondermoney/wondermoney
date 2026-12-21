// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import OnboardingGoalsUpload, {
  resetOnboardingGoalsUploadAttempts,
} from "@/components/onboarding/OnboardingGoalsUpload";
import {
  getFirstRunState,
  patchFirstRunState,
} from "@/lib/onboarding/firstRunOnboarding";

import commonMessages from "../../../messages/en/common.json";
import onboardingMessages from "../../../messages/en/onboarding.json";
import FirstRunGoalsStep from "./FirstRunGoalsStep";

/*
 * The goals onboarding asks for are kept on the account: choosing them saves them there and
 * records them, and an answer this browser kept from before is uploaded once, while the account
 * holds none.
 */

const messages = { ...commonMessages, ...onboardingMessages };
const copy = messages.onboarding.firstRun.goals;

const h = vi.hoisted(() => ({
  track: vi.fn(),
  push: vi.fn(),
  footer: null as ReactNode,
  server: { onboardingGoals: [] as string[] },
  patch: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("@/lib/api/api", () => ({
  default: { get: h.get, patch: h.patch },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: () => {} }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("./FirstRunOnboardingRouteShell", () => ({
  useFirstRunOnboardingFooter: () => (footer: ReactNode) => {
    h.footer = footer;
  },
}));

function renderWithProviders(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(wrap(ui));
  return { ...view, rerenderWithProviders: (next: ReactNode) => view.rerender(wrap(next)) };
}

beforeEach(() => {
  window.localStorage.clear();
  resetOnboardingGoalsUploadAttempts();
  h.track.mockReset();
  h.push.mockReset();
  h.footer = null;
  h.server = { onboardingGoals: [] };
  h.get.mockReset().mockImplementation(async () => ({
    data: { previewFeatures: false, ...h.server },
  }));
  h.patch.mockReset().mockImplementation(async (_url: string, input: object) => {
    Object.assign(h.server, input);
    return { data: { previewFeatures: false, ...h.server } };
  });
});

afterEach(cleanup);

test("offers the credit card goal, and saves and records the chosen goals on Continue", async () => {
  const user = userEvent.setup();
  renderWithProviders(<FirstRunGoalsStep />);

  const creditCard = screen.getByRole("checkbox", {
    name: new RegExp(copy.options.credit_card),
  });
  await user.click(creditCard);
  await user.click(
    screen.getByRole("checkbox", { name: new RegExp(copy.options.budget) }),
  );

  const footer = renderWithProviders(<>{h.footer}</>);
  await user.click(footer.getByRole("button", { name: copy.cta }));

  await waitFor(() => assert.equal(h.track.mock.calls.length, 1));
  assert.deepEqual(h.patch.mock.calls, [
    ["/v1/user/me/preferences", { onboardingGoals: ["credit_card", "budget"] }],
  ]);
  assert.deepEqual(h.track.mock.calls, [
    ["onboarding_goals_selected", { goals: ["credit_card", "budget"] }],
  ]);
  assert.deepEqual(getFirstRunState("user-1").selectedGoals, [
    "credit_card",
    "budget",
  ]);
  assert.deepEqual(h.push.mock.calls, [["/onboarding/privacy"]]);
});

test("going back and continuing with the same goals saves and records them once", async () => {
  const user = userEvent.setup();
  const view = renderWithProviders(<FirstRunGoalsStep />);
  await user.click(
    view.getByRole("checkbox", { name: new RegExp(copy.options.credit_card) }),
  );

  const footer = renderWithProviders(<>{h.footer}</>);
  await user.click(footer.getByRole("button", { name: copy.cta }));
  await waitFor(() => assert.equal(h.track.mock.calls.length, 1));
  await user.click(footer.getByRole("button", { name: copy.cta }));
  await act(async () => {});

  assert.equal(h.patch.mock.calls.length, 1);
  assert.equal(h.track.mock.calls.length, 1);
});

test("skipping the goals saves and records nothing", async () => {
  const user = userEvent.setup();
  renderWithProviders(<FirstRunGoalsStep />);
  await user.click(
    screen.getByRole("checkbox", { name: new RegExp(copy.options.spending) }),
  );

  const footer = renderWithProviders(<>{h.footer}</>);
  await user.click(
    footer.getByRole("button", { name: messages.onboarding.firstRun.skipStep }),
  );

  assert.equal(h.patch.mock.calls.length, 0);
  assert.deepEqual(
    h.track.mock.calls.map(([event]) => event),
    ["onboarding_step_skipped"],
  );
});

test("uploads the goals this browser kept, once, while the account holds none", async () => {
  patchFirstRunState({ selectedGoals: ["credit_card"] }, "user-1");

  const view = renderWithProviders(<OnboardingGoalsUpload />);
  await waitFor(() => assert.equal(h.patch.mock.calls.length, 1));
  view.rerenderWithProviders(<OnboardingGoalsUpload />);
  await act(async () => {});

  assert.deepEqual(h.patch.mock.calls, [
    ["/v1/user/me/preferences", { onboardingGoals: ["credit_card"] }],
  ]);
  assert.deepEqual(h.track.mock.calls, [
    ["onboarding_goals_selected", { goals: ["credit_card"] }],
  ]);
});

test("leaves goals the account already holds alone", async () => {
  h.server = { onboardingGoals: ["spending"] };
  patchFirstRunState({ selectedGoals: ["credit_card"] }, "user-1");

  renderWithProviders(<OnboardingGoalsUpload />);
  await waitFor(() => assert.equal(h.get.mock.calls.length, 1));
  await act(async () => {});

  assert.equal(h.patch.mock.calls.length, 0);
  assert.equal(h.track.mock.calls.length, 0);
});
