// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ONBOARDING_GOAL_IDS } from "@wondermoney/shared/onboarding-goals";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { SIGNUP_FLOW_PARAM } from "@/lib/onboarding/signup-goal";

import enMessages from "../../messages/en/common.json";
import SignupForm from "./SignupForm";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
  social: vi.fn(async (_input: { provider: string; callbackURL: string }) => ({
    error: null,
  })),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  useSearchParams: () => new URLSearchParams("next=%2Fen%2Faccounts"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: {
    signIn: { social: mocks.social },
    signUp: {
      email: async () => ({ data: { user: { id: "user-1" } }, error: null }),
    },
  },
}));
vi.mock("@/lib/auth/complete-auth", () => ({
  completeAuthAndRedirect: mocks.complete,
}));
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ capture: () => {} }),
}));
vi.mock("react-google-recaptcha-v3", () => ({
  useGoogleReCaptcha: () => ({ executeRecaptcha: undefined }),
}));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));

const messages = enMessages.signupJourney;
const loginHref = "/auth/login?next=%2Fen%2Faccounts";
const button = (name: string) => screen.getByRole("button", { name });
function start(overrides?: Parameters<typeof instanceFeatures>[0]) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider
      client={queryClientWithInstance(instanceFeatures(overrides))}
    >
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <SignupForm
          journey={{ loginHref, agreement: <p>Terms and privacy</p> }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}

afterEach(() => {
  cleanup();
  mocks.social.mockClear();
  mocks.complete.mockClear();
  window.sessionStorage.clear();
});

test("welcome shows an example, a direct login and the security explanation before requesting personal details", async () => {
  const user = start();
  assert.ok(screen.getByText(messages.welcomeTitle));
  assert.ok(screen.getByText("€2,530.00"));
  assert.equal(
    screen
      .getByRole("link", { name: messages.haveAccount })
      .getAttribute("href"),
    loginHref,
  );
  assert.equal(screen.queryByRole("textbox"), null);
  await user.click(button("WonderMoney can’t move your money"));
  assert.ok(screen.getByRole("dialog", { name: messages.security.title }));
  assert.ok(screen.getByText(messages.security.encryption.body));
  await user.keyboard("{Escape}");
  await user.click(button(messages.start));
  assert.equal(
    document.activeElement,
    screen.getByRole("heading", { name: messages.goalTitle }),
  );
});

test("each single tap personalizes registration, Back allows changing the goal, Decide later skips the summary", async () => {
  const user = start();
  await user.click(button(messages.start));
  for (const goal of ONBOARDING_GOAL_IDS) {
    await user.click(button(messages.goals[goal]));
    assert.ok(screen.getByText(messages.registerTitle));
    assert.ok(
      screen.getByText(
        messages.actions[goal].replace("{instanceName}", "WonderMoney"),
      ),
    );
    assert.equal(
      Boolean(screen.queryByText(messages.yourGoal)),
      goal !== "exploring",
    );
    assert.ok(screen.getByText("Terms and privacy"));
    assert.ok(button(messages.google));
    assert.ok(button(messages.email));
    assert.equal(screen.queryByRole("textbox"), null);
    assert.equal(
      screen.getByRole("link", { name: messages.member }).getAttribute("href"),
      loginHref,
    );
    await user.click(
      screen.getAllByRole("button", { name: enMessages.back })[0],
    );
  }
});

test("email stays in registration, hides provider choices and passes the goal only to the client handoff", async () => {
  const user = start();
  await user.click(button(messages.start));
  await user.click(button(messages.goals.budget));
  await user.click(button(messages.email));
  assert.equal(screen.queryByText(messages.google), null);
  assert.equal(screen.queryByText(messages.email), null);
  await user.type(screen.getByLabelText(/email/i), "new@example.com");
  await user.type(
    screen.getByLabelText(/password/i, { selector: "input" }),
    "StrongPass123!",
  );
  await user.click(button(enMessages["join-now"]));
  await waitFor(() => assert.equal(mocks.complete.mock.calls.length, 1));
  const [, body, , next, options] = mocks.complete.mock.calls[0];
  assert.equal(next, "/en/accounts");
  assert.deepEqual(options, { accountId: "user-1", signupGoal: "budget" });
  assert.equal(JSON.stringify(body).includes("budget"), false);
});

for (const provider of ["google", "oidc"]) {
  test(`${provider} passes an opaque signup flow id and keeps next`, async () => {
    const oidcOnly = provider === "oidc";
    const user = start(
      oidcOnly
        ? {
            oidc: { name: "Office" },
            passwordSignIn: false,
            googleSignIn: false,
          }
        : {},
    );
    await user.click(button(messages.start));
    await user.click(button(messages.goals.credit_card));
    assert.equal(Boolean(screen.queryByText(messages.email)), !oidcOnly);
    await user.click(
      button(oidcOnly ? "Sign in with Office" : messages.google),
    );
    const input = mocks.social.mock.calls[0][0];
    const callback = new URL(input.callbackURL);
    assert.equal(input.provider, provider);
    assert.equal(callback.searchParams.get("next"), "/en/accounts");
    assert.ok(callback.searchParams.has(SIGNUP_FLOW_PARAM));
    assert.equal(callback.href.includes("credit_card"), false);
  });
}

test("unavailable features are not offered", async () => {
  const user = start({
    googleSignIn: false,
    bankSync: false,
    fileStorage: false,
  });
  await user.click(button(messages.start));
  await user.click(button(messages.goals.all_in_one));
  assert.ok(screen.getByText(messages.actions.manual));
  assert.equal(screen.queryByText(messages.google), null);
  assert.equal(screen.queryByText(enMessages.or), null);
  assert.ok(button(messages.email));
  await user.click(screen.getAllByRole("button", { name: enMessages.back })[0]);
  await user.click(button(messages.goals.spending));
  assert.ok(screen.getByText(messages.actions.manual));
});
