// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import FirstRunGoalsStep from "./FirstRunGoalsStep";

/*
 * The goals step starts from the goals the account already holds (chosen on another device, or
 * on an earlier pass through onboarding), falling back to what this browser kept; showing them
 * saves and records nothing.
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
  userId: "user-1",
}));

vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("@/lib/api/api", () => ({
  default: { get: h.get, patch: h.patch },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: () => {} }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: h.userId }),
}));
vi.mock("./FirstRunOnboardingRouteShell", () => ({
  useFirstRunOnboardingFooter: () => (footer: ReactNode) => {
    h.footer = footer;
  },
}));

function renderStep() {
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
  const view = render(wrap(<FirstRunGoalsStep />));
  return {
    ...view,
    /** The footer the step handed the shell, rendered with the step's query client. */
    renderFooter: () => render(wrap(<>{h.footer}</>)),
  };
}

/** The goals shown ticked, in the order they are offered. */
function ticked(): string[] {
  return (Object.keys(copy.options) as (keyof typeof copy.options)[]).filter(
    (goal) =>
      screen
        .getByRole("checkbox", { name: new RegExp(copy.options[goal]) })
        .getAttribute("aria-checked") === "true",
  );
}

beforeEach(() => {
  window.localStorage.clear();
  h.track.mockReset();
  h.push.mockReset();
  h.footer = null;
  h.userId = "user-1";
  h.server = { onboardingGoals: [] };
  h.get.mockReset().mockImplementation(async () => ({
    data: { previewFeatures: false, ...h.server },
  }));
  h.patch
    .mockReset()
    .mockImplementation(async (_url: string, input: object) => {
      Object.assign(h.server, input);
      return { data: { previewFeatures: false, ...h.server } };
    });
});

afterEach(cleanup);

test("shows the goals the account holds ticked", async () => {
  h.server = { onboardingGoals: ["credit_card", "budget"] };
  renderStep();

  await waitFor(() => assert.deepEqual(ticked(), ["budget", "credit_card"]));
});

test("prefers the account's goals to the ones this browser kept", async () => {
  h.server = { onboardingGoals: ["spending"] };
  patchFirstRunState({ selectedGoals: ["exploring"] }, "user-1");
  renderStep();

  await waitFor(() => assert.deepEqual(ticked(), ["spending"]));
});

test("falls back to the goals this browser kept while the account holds none", async () => {
  patchFirstRunState({ selectedGoals: ["exploring"] }, "user-1");
  renderStep();
  await waitFor(() => assert.equal(h.get.mock.calls.length, 1));
  await act(async () => {});

  assert.deepEqual(ticked(), ["exploring"]);
});

test("ignores goals this release does not know", async () => {
  h.server = { onboardingGoals: ["a_goal_from_later", "budget"] };
  renderStep();

  await waitFor(() => assert.deepEqual(ticked(), ["budget"]));
});

test("saves and records nothing when the person continues with the account's goals unchanged", async () => {
  const user = userEvent.setup();
  h.server = { onboardingGoals: ["credit_card", "budget"] };
  const view = renderStep();
  await waitFor(() => assert.deepEqual(ticked(), ["budget", "credit_card"]));

  const footer = view.renderFooter();
  await user.click(footer.getByRole("button", { name: copy.cta }));
  await act(async () => {});

  assert.equal(h.patch.mock.calls.length, 0);
  assert.equal(h.track.mock.calls.length, 0);
  assert.deepEqual(getFirstRunState("user-1").selectedGoals, [
    "credit_card",
    "budget",
  ]);
  assert.deepEqual(h.push.mock.calls, [["/onboarding/privacy"]]);
});

test("saves and records nothing when the account also holds a goal from a newer release and the shown goals are unchanged", async () => {
  const user = userEvent.setup();
  h.server = { onboardingGoals: ["a_goal_from_later", "budget"] };
  const view = renderStep();
  await waitFor(() => assert.deepEqual(ticked(), ["budget"]));

  const footer = view.renderFooter();
  await user.click(footer.getByRole("button", { name: copy.cta }));
  await act(async () => {});

  assert.equal(h.patch.mock.calls.length, 0);
  assert.equal(h.track.mock.calls.length, 0);
  assert.deepEqual(h.server.onboardingGoals, ["a_goal_from_later", "budget"]);
});

test("a change starts from the account's goals, and Continue saves the result", async () => {
  const user = userEvent.setup();
  h.server = { onboardingGoals: ["budget"] };
  const view = renderStep();
  await waitFor(() => assert.deepEqual(ticked(), ["budget"]));

  await user.click(
    within(view.container).getByRole("checkbox", {
      name: new RegExp(copy.options.spending),
    }),
  );
  const footer = view.renderFooter();
  await user.click(footer.getByRole("button", { name: copy.cta }));

  await waitFor(() => assert.equal(h.track.mock.calls.length, 1));
  assert.deepEqual(h.patch.mock.calls, [
    ["/v1/user/me/preferences", { onboardingGoals: ["budget", "spending"] }],
  ]);
  assert.deepEqual(h.track.mock.calls, [
    ["onboarding_goals_selected", { goals: ["budget", "spending"] }],
  ]);
});

test("keeps what the person ticked when the account answers afterwards", async () => {
  const user = userEvent.setup();
  h.server = { onboardingGoals: ["spending"] };
  let answer: (value: unknown) => void = () => undefined;
  h.get.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  renderStep();
  await user.click(
    screen.getByRole("checkbox", { name: new RegExp(copy.options.exploring) }),
  );

  await act(async () => {
    answer({ data: { previewFeatures: false, ...h.server } });
  });

  assert.deepEqual(ticked(), ["exploring"]);
});
