// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import LoginPage from "@/app/[locale]/(no-layout)/auth/login/page";

import enMessages from "../../messages/en/common.json";
import SignupForm from "./SignupForm";

const mocks = vi.hoisted(() => ({
  completeAuthAndRedirect: vi.fn(
    async (..._args: unknown[]) => ({ ok: true as const }),
  ),
  searchParams: new URLSearchParams("next=%2Fpt%2Fbudgets%2Ffrom-calculator"),
  signUpEmail: vi.fn(async (_input: { callbackURL: string; fetchOptions?: { headers?: Record<string, string> } }) => ({
    data: { user: { id: "user-1" } },
    error: null,
  })),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "pt" }),
  useSearchParams: () => mocks.searchParams,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: {
    signIn: { social: vi.fn() },
    signUp: { email: mocks.signUpEmail },
  },
}));
vi.mock("@/lib/auth/complete-auth", () => ({
  completeAuthAndRedirect: mocks.completeAuthAndRedirect,
}));
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ capture: () => {} }),
}));
vi.mock("react-google-recaptcha-v3", () => ({
  useGoogleReCaptcha: () => ({ executeRecaptcha: undefined }),
}));

afterEach(() => {
  cleanup();
  mocks.completeAuthAndRedirect.mockClear();
  mocks.signUpEmail.mockClear();
  mocks.searchParams = new URLSearchParams(
    "next=%2Fpt%2Fbudgets%2Ffrom-calculator",
  );
});

function wrap(ui: ReactNode) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { enabled: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={enMessages}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

test("LoginPage preserves a safe calculator handoff next path on the Sign up link", () => {
  render(wrap(<LoginPage />));
  const signupLink = screen.getByRole("link", { name: "Create an account" });
  assert.equal(
    signupLink.getAttribute("href"),
    "/auth/signup?next=%2Fpt%2Fbudgets%2Ffrom-calculator",
  );
});

test("LoginPage drops an unsafe external next path from the Sign up link", () => {
  mocks.searchParams = new URLSearchParams("next=https%3A%2F%2Fevil.example");
  render(wrap(<LoginPage />));
  const signupLink = screen.getByRole("link", { name: "Create an account" });
  assert.equal(signupLink.getAttribute("href"), "/auth/signup");
});

test("SignupForm keeps the destination in the verification email and the app handoff", async () => {
  const user = userEvent.setup();
  render(wrap(<SignupForm />));

  await user.type(screen.getByLabelText(/email/i), "new@example.com");
  await user.type(
    screen.getByLabelText(/password/i, { selector: "input" }),
    "StrongPass123!",
  );
  await user.click(screen.getByRole("button", { name: /join now/i }));

  const signup = mocks.signUpEmail.mock.calls[0]?.[0];
  assert.ok(signup);
  const verification = new URL(signup.callbackURL);
  assert.equal(verification.pathname, "/pt/auth/login");
  assert.equal(verification.searchParams.get("next"), "/pt/budgets/from-calculator");

  assert.equal(mocks.completeAuthAndRedirect.mock.calls.length, 1);
  assert.equal(
    mocks.completeAuthAndRedirect.mock.calls[0]?.[3],
    "/pt/budgets/from-calculator",
  );
});

test("SignupForm reached from a calculator handoff forwards its attribution with the review screen as next", async () => {
  // Where `POST /api/calculator-handoff` sends a signed-out visitor
  // (`lib/calculator-handoff/signup-redirect.ts`).
  mocks.searchParams = new URLSearchParams(
    "next=%2Fpt%2Fbudgets%2Ffrom-calculator&landing_source=toolNetSalary&referrer_class=search",
  );
  const user = userEvent.setup();
  render(wrap(<SignupForm />));

  await user.type(screen.getByLabelText(/email/i), "new@example.com");
  await user.type(
    screen.getByLabelText(/password/i, { selector: "input" }),
    "StrongPass123!",
  );
  await user.click(screen.getByRole("button", { name: /join now/i }));

  const [, body, , next] = mocks.completeAuthAndRedirect.mock.calls[0] ?? [];
  assert.equal(next, "/pt/budgets/from-calculator");
  assert.equal((body as { landingSource?: string }).landingSource, "toolNetSalary");
  assert.equal((body as { referrerClass?: string }).referrerClass, "search");
});

async function submitSignup(ui: ReactNode, email?: string) {
  const user = userEvent.setup();
  render(wrap(ui));
  if (email) await user.type(screen.getByLabelText(/email/i), email);
  await user.type(
    screen.getByLabelText(/password/i, { selector: "input" }),
    "StrongPass123!",
  );
  await user.click(screen.getByRole("button", { name: /join now/i }));
  assert.equal(mocks.signUpEmail.mock.calls.length, 1);
  const signup = mocks.signUpEmail.mock.calls[0]?.[0];
  assert.ok(signup);
  return signup;
}

test("SignupForm from a household invite sends the invite token with the sign-up", async () => {
  const token = "ab".repeat(32);
  const request = await submitSignup(
    <SignupForm inviteToken={token} lockedEmail="invited@example.com" />,
  );

  assert.equal(request.fetchOptions?.headers?.["x-invite-token"], token);
});

test("SignupForm without an invite sends no invite token", async () => {
  const request = await submitSignup(<SignupForm />, "new@example.com");

  assert.equal(request.fetchOptions?.headers?.["x-invite-token"], undefined);
});
